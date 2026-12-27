import * as NodeCrypto from "node:crypto";
import * as NodeSqlite from "node:sqlite";
import type { Books } from "../books.ts";
import { idleMinutes, type AccessStatus } from "../idleLock.ts";
import type { Member } from "../members.ts";
import type { WorkspaceSession } from "../ownerSessions.ts";
import { Problem } from "./ledger.ts";
import { windowsProtection } from "./windowsProtection.ts";

const fresh = () => NodeCrypto.randomBytes(32).toString("base64url");
const digest = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
type Session = {
  member?: Member;
  publicId: string;
  created: number;
  absolute: number;
  lastActivity: number;
};
export type BackupProtection = { generation: string; wrapped: Uint8Array };
export type LiveProtection = BackupProtection & { state: "encrypt" | "on" | "decrypt" };

function derive(password: unknown, salt: string) {
  if (typeof password !== "string" || password.trim().length < 12 || password.length > 256)
    throw new Problem("Enter a passphrase of 12 to 256 characters.");
  return new Promise<Buffer>((resolve, reject) => {
    NodeCrypto.scrypt(
      password,
      salt,
      32,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      },
    );
  });
}

function normalizeUsername(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9._-]{3,40}$/.test(value))
    throw new Problem("Use 3 to 40 letters, digits, dots, underscores or hyphens.");
  return value.toLowerCase();
}

// Store account verification data separately so downloaded books never grant access.
export class LocalAccess {
  private db: NodeSqlite.DatabaseSync;
  private sessions = new Map<string, Session>();
  private minutes: number;
  private pending = false;
  private lockVersion = 0;
  private failures = 0;
  private retryAfter = 0;

  constructor(file = ":memory:") {
    this.db = new NodeSqlite.DatabaseSync(file);
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, verifier BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, role TEXT NOT NULL,
        companyId TEXT NOT NULL, salt TEXT NOT NULL, verifier BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS clients (company TEXT PRIMARY KEY, digest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS gst_keys (company TEXT PRIMARY KEY, wrapped BLOB NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS draft_keys (
        company TEXT NOT NULL, operator TEXT NOT NULL, wrapped BLOB NOT NULL,
        PRIMARY KEY (company, operator)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS gst_dispatch (identity TEXT PRIMARY KEY, receipt BLOB) STRICT;
      CREATE TABLE IF NOT EXISTS backup_protection (id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL, wrapped BLOB NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS backup_mirror (id INTEGER PRIMARY KEY CHECK(id=1), drive TEXT NOT NULL, volume TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS live_protection (id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL, wrapped BLOB NOT NULL, state TEXT NOT NULL, fingerprint TEXT) STRICT;
      CREATE TABLE IF NOT EXISTS idle_policy (id INTEGER PRIMARY KEY CHECK(id=1), minutes INTEGER NOT NULL);`);
    this.minutes = Number(
      this.db.prepare("SELECT minutes FROM idle_policy WHERE id=1").get()?.minutes ?? 0,
    );
  }
  close() {
    this.db.close();
  }
  get enabled() {
    return !!this.db.prepare("SELECT 1 FROM owner").get();
  }
  async draftKey(company: string, operator: string, cookie?: string) {
    const check = () => {
      const member = this.member(cookie);
      if (
        !this.allowed(cookie) ||
        (member?.id ?? "owner") !== operator ||
        (member && (member.companyId !== company || member.role === "viewer"))
      )
        throw new Problem("Sign in again to recover drafts.", 403);
    };
    check();
    if (!windowsProtection.supported) throw new Problem("Windows protection unavailable.", 503);
    const read = () =>
      this.db
        .prepare("SELECT wrapped FROM draft_keys WHERE company=? AND operator=?")
        .get(company, operator)?.wrapped;
    let wrapped = read();
    if (!wrapped) {
      const key = NodeCrypto.randomBytes(32).toString("hex");
      const protectedKey = await windowsProtection.protect(key);
      check();
      // Two tabs may open the same company for the first time together.
      if (
        this.db
          .prepare("INSERT OR IGNORE INTO draft_keys VALUES(?,?,?)")
          .run(company, operator, protectedKey).changes
      )
        return key;
      wrapped = read();
    }
    if (!(wrapped instanceof Uint8Array)) throw new Problem("Draft recovery unavailable.", 503);
    const key = await windowsProtection.unprotect(wrapped);
    check();
    return key;
  }
  gstKey(company: string) {
    const key = this.db
      .prepare("SELECT wrapped FROM gst_keys WHERE company=?")
      .get(company)?.wrapped;
    if (key instanceof Uint8Array) return key;
  }
  setGstKey(company: string, key?: Uint8Array) {
    if (key) this.db.prepare("INSERT OR REPLACE INTO gst_keys VALUES(?,?)").run(company, key);
    else this.db.prepare("DELETE FROM gst_keys WHERE company=?").run(company);
  }
  dispatch(irn: string) {
    const row = this.db
      .prepare("SELECT receipt FROM gst_dispatch WHERE identity=?")
      .get(digest(irn));
    return row?.receipt instanceof Uint8Array ? row.receipt : row ? null : undefined;
  }
  recordDispatch(irn: string, receipt: Uint8Array | null) {
    this.db.prepare("INSERT OR REPLACE INTO gst_dispatch VALUES(?,?)").run(digest(irn), receipt);
  }
  backupMirror() {
    const row = this.db.prepare("SELECT drive,volume FROM backup_mirror WHERE id=1").get();
    if (!row) return;
    const { drive, volume } = row;
    if (
      typeof drive !== "string" ||
      !/^[A-Z]$/.test(drive) ||
      typeof volume !== "string" ||
      !/^\d+$/.test(volume)
    )
      throw new Problem("Invalid backup drive setting.", 503);
    return { drive, volume };
  }
  saveBackupMirror(
    setting: { drive: string; volume: string } | undefined,
    cookie: string | undefined,
  ) {
    this.requireOwner(cookie);
    if (!setting) {
      this.db.exec("DELETE FROM backup_mirror");
      return;
    }
    if (!/^[A-Z]$/.test(setting.drive) || !/^\d+$/.test(setting.volume))
      throw new Problem("Invalid backup drive setting.");
    this.db
      .prepare("INSERT OR REPLACE INTO backup_mirror VALUES(1,?,?)")
      .run(setting.drive, setting.volume);
  }
  backupProtection(): BackupProtection | undefined {
    const row = this.db
      .prepare("SELECT generation,wrapped FROM backup_protection WHERE id=1")
      .get();
    if (!row) return;
    if (
      typeof row.generation !== "string" ||
      !/^[a-f0-9]{32}$/.test(row.generation) ||
      !(row.wrapped instanceof Uint8Array)
    )
      throw new Problem("Invalid automatic backup settings.", 503);
    return { generation: row.generation, wrapped: row.wrapped };
  }
  saveBackupProtection(setting: BackupProtection | undefined, cookie: string | undefined) {
    this.requireOwner(cookie);
    if (!setting && this.liveProtection())
      throw new Problem(
        "Turn off live encryption and restart Raven before disabling encrypted backups.",
        409,
      );
    if (setting)
      this.db
        .prepare("INSERT OR REPLACE INTO backup_protection VALUES(1,?,?)")
        .run(setting.generation, setting.wrapped);
    else this.db.exec("DELETE FROM backup_protection");
  }
  liveProtection(): LiveProtection | undefined {
    const row = this.db
      .prepare("SELECT generation,wrapped,state FROM live_protection WHERE id=1")
      .get();
    if (!row) return;
    const { generation, wrapped, state } = row;
    if (
      typeof generation !== "string" ||
      !/^[a-f0-9]{32}$/.test(generation) ||
      !(wrapped instanceof Uint8Array) ||
      !wrapped.length ||
      (state !== "encrypt" && state !== "on" && state !== "decrypt")
    )
      throw new Problem("Invalid live encryption settings. Recovery required.", 503);
    return { generation, wrapped, state };
  }
  setLiveProtection(setting: LiveProtection | undefined) {
    if (!setting) this.db.exec("DELETE FROM live_protection");
    else
      this.db
        .prepare("INSERT OR REPLACE INTO live_protection VALUES(1,?,?,?,NULL)")
        .run(setting.generation, setting.wrapped, setting.state);
  }
  conversionFingerprint(value?: string) {
    if (value) this.db.prepare("UPDATE live_protection SET fingerprint=? WHERE id=1").run(value);
    return this.db.prepare("SELECT fingerprint FROM live_protection WHERE id=1").get()?.fingerprint;
  }
  private session(cookie: string | undefined) {
    return (
      cookie
        ?.split(";")
        .map((x) => x.trim())
        .find((x) => x.startsWith("raven_session="))
        ?.slice("raven_session=".length) ?? ""
    );
  }
  private deadline(session: Session) {
    return this.minutes
      ? Math.min(session.absolute, session.lastActivity + this.minutes * 60_000)
      : session.absolute;
  }
  private validSession(id: string, now: number) {
    const session = this.sessions.get(id);
    if (!session) return;
    if (session.lastActivity <= now && now < this.deadline(session)) return session;
    this.sessions.delete(id);
  }
  allowed(cookie: string | undefined) {
    return !this.enabled || !!this.validSession(this.session(cookie), Date.now());
  }
  member(cookie: string | undefined): Member | undefined {
    const member = this.validSession(this.session(cookie), Date.now())?.member;
    return member && { ...member };
  }
  signOut(cookie: string | undefined): void {
    this.sessions.delete(this.session(cookie));
  }
  members(cookie: string | undefined): Member[] {
    this.requireOwner(cookie);
    return this.db
      .prepare("SELECT id,username,role,companyId FROM members ORDER BY username")
      .all()
      .map((row) => ({ ...row }) as Member);
  }
  async manageMember(cookie: string | undefined, input: unknown): Promise<Member[]> {
    this.requireOwner(cookie);
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Problem("Invalid member settings.");
    const { action, username, role, companyId, password, id } = input as Record<string, unknown>;
    if (action !== "create" && action !== "update" && action !== "remove")
      throw new Problem("Choose a member action.");
    const memberId = action === "create" ? NodeCrypto.randomUUID() : id;
    if (typeof memberId !== "string" || !memberId) throw new Problem("Choose a member.");
    if (action === "remove") {
      if (!this.db.prepare("DELETE FROM members WHERE id=?").run(memberId).changes)
        throw new Problem("Member no longer exists.", 404);
      this.db.prepare("DELETE FROM draft_keys WHERE operator=?").run(memberId);
    } else {
      if (role !== "accountant" && role !== "clerk" && role !== "viewer")
        throw new Problem("Choose a member role.");
      if (
        typeof companyId !== "string" ||
        !companyId ||
        companyId.trim() !== companyId ||
        companyId.length > 256 ||
        companyId.includes("\0")
      )
        throw new Problem("Choose a company.");
      if (action === "create") {
        const name = normalizeUsername(username);
        if (name === "owner") throw new Problem("The owner username is reserved.");
        const salt = fresh();
        const verifier = await derive(password, salt);
        this.requireOwner(cookie);
        if (
          !this.db
            .prepare("INSERT INTO members VALUES(?,?,?,?,?,?) ON CONFLICT(username) DO NOTHING")
            .run(memberId, name, role, companyId, salt, verifier).changes
        )
          throw new Problem("Username already in use.", 409);
      } else {
        const salt = password === undefined ? null : fresh();
        const verifier = salt ? await derive(password, salt) : null;
        this.requireOwner(cookie);
        if (
          !this.db
            .prepare(`UPDATE members SET role=?,companyId=?,
          salt=COALESCE(?,salt),verifier=COALESCE(?,verifier) WHERE id=?`)
            .run(role, companyId, salt, verifier, memberId).changes
        )
          throw new Problem("Member no longer exists.", 404);
      }
    }
    for (const [token, session] of this.sessions)
      if (session.member?.id === memberId) this.sessions.delete(token);
    return this.members(cookie);
  }
  status(cookie: string | undefined): AccessStatus {
    const enabled = this.enabled;
    const now = Date.now();
    const session = this.validSession(this.session(cookie), now);
    return {
      ...(session?.member && { member: { ...session.member } }),
      enabled,
      locked: enabled && !session,
      idleMinutes: session ? this.minutes : 0,
      remainingMs: session ? this.deadline(session) - now : 0,
      canExtend: !!session && this.deadline(session) < session.absolute,
    };
  }
  private requireSession(cookie: string | undefined, now: number) {
    const session = this.validSession(this.session(cookie), now);
    if (!this.enabled || !session) throw new Problem("Unlock Raven to continue.", 401);
    return session;
  }
  requireOwner(cookie: string | undefined) {
    this.ownerSession(cookie, Date.now());
  }
  private ownerSession(cookie: string | undefined, now: number) {
    const session = this.requireSession(cookie, now);
    if (session.member) throw new Problem("Owner access required.", 403);
    return session;
  }
  private listSessions(current: Session, now: number) {
    const result: WorkspaceSession[] = [];
    for (const token of this.sessions.keys()) {
      const session = this.validSession(token, now);
      if (!session) continue;
      result.push({
        ...(session.member && { member: { ...session.member } }),
        id: session.publicId,
        current: session === current,
        created: session.created,
        lastActivity: session.lastActivity,
        expires: this.deadline(session),
      });
    }
    return result.sort((a, b) => Number(b.current) - Number(a.current) || b.created - a.created);
  }
  sessionsFor(cookie: string | undefined) {
    const now = Date.now();
    return this.listSessions(this.ownerSession(cookie, now), now);
  }
  revokeSession(cookie: string | undefined, id: unknown) {
    const now = Date.now();
    const current = this.ownerSession(cookie, now);
    if (typeof id !== "string" || !id || id === current.publicId)
      throw new Problem("Choose another session.");
    for (const [token, session] of this.sessions) {
      if (session.publicId === id && this.validSession(token, now)) {
        this.sessions.delete(token);
        return this.listSessions(current, now);
      }
    }
    throw new Problem("This session has already ended. Refresh the session list.", 404);
  }
  updateIdle(cookie: string | undefined, action: "idle" | "activity", value: unknown) {
    const now = Date.now();
    const session = this.requireSession(cookie, now);
    if (action === "idle") {
      this.requireOwner(cookie);
      if (typeof value !== "number" || !idleMinutes.includes(value))
        throw new Problem("Choose an inactivity timeout.");
      this.db.prepare("INSERT OR REPLACE INTO idle_policy VALUES(1,?)").run(value);
      // Discard sessions that already expired under the old policy before relaxing it.
      for (const id of this.sessions.keys()) this.validSession(id, now);
      this.minutes = value;
    }
    session.lastActivity = now;
    return this.status(cookie);
  }
  lock() {
    this.lockVersion++;
    this.sessions.clear();
  }
  async authenticate(
    action: "enable" | "unlock" | "change" | "disable",
    password: unknown,
    next: unknown,
    cookie?: string,
    username?: unknown,
  ) {
    if (this.pending || this.retryAfter > Date.now())
      throw new Problem("Wait a moment before trying again.", 429);
    this.pending = true;
    try {
      const version = this.lockVersion;
      const previous = this.session(cookie);
      const replacing = this.validSession(previous, Date.now());
      let member: Member | undefined;
      // Verifying and changing a passphrase can span a lock or an idle deadline.
      const checkAccess = () => {
        if (
          version !== this.lockVersion ||
          (replacing && this.validSession(previous, Date.now()) !== replacing)
        )
          throw new Problem("Unlock Raven to continue.", 401);
        if (action === "change" || action === "disable") this.requireOwner(cookie);
      };
      const owner = this.db.prepare("SELECT salt, verifier FROM owner WHERE id=1").get();
      if ((action === "enable") === !!owner)
        throw new Problem("Access settings changed. Refresh Raven.", 409);
      checkAccess();
      if (owner) {
        const name =
          action === "unlock" && username !== undefined ? normalizeUsername(username) : "owner";
        const staff = name !== "owner";
        const row = staff
          ? this.db.prepare("SELECT id,salt,verifier FROM members WHERE username=?").get(name)
          : owner;
        const key = await derive(password, String(row?.salt ?? fresh()));
        checkAccess();
        if (!row || !NodeCrypto.timingSafeEqual(key, row.verifier as Uint8Array)) {
          this.failures++;
          this.retryAfter = Date.now() + Math.min(30000, 250 * 2 ** Math.min(7, this.failures));
          throw new Problem("Incorrect passphrase.", 401);
        }
        if (staff) {
          // A member may have been reassigned, removed or given a new password during scrypt.
          const current = this.db
            .prepare("SELECT id,username,role,companyId FROM members WHERE id=? AND salt=?")
            .get(String(row.id), String(row.salt));
          if (!current) throw new Problem("Sign in again.", 401);
          member = { ...current } as Member;
        }
      }
      this.failures = 0;
      if (action === "disable") {
        if (this.db.prepare("SELECT 1 FROM members LIMIT 1").get())
          throw new Problem("Remove all members before removing the owner passphrase.", 409);
        if (this.backupProtection() || this.liveProtection())
          throw new Problem(
            "Turn off automatic backup encryption before removing the owner passphrase.",
            409,
          );
        this.db.exec(
          "BEGIN IMMEDIATE; DELETE FROM clients; DELETE FROM gst_keys; DELETE FROM idle_policy; DELETE FROM owner; COMMIT;",
        );
        this.minutes = 0;
        this.lock();
        return "";
      }
      if (action !== "unlock") {
        const salt = fresh();
        const verifier = await derive(next, salt);
        checkAccess();
        if (action === "enable")
          this.db.prepare("INSERT INTO owner VALUES(1,?,?)").run(salt, verifier);
        else this.db.prepare("UPDATE owner SET salt=?,verifier=? WHERE id=1").run(salt, verifier);
        this.lock();
      }
      this.signOut(cookie);
      const id = fresh();
      const now = Date.now();
      // A busy member must never evict another account's sessions.
      const ownTokens: string[] = [];
      for (const token of this.sessions.keys()) {
        const session = this.validSession(token, now);
        if (session && session.member?.id === member?.id) ownTokens.push(token);
      }
      if (ownTokens.length >= 32) this.sessions.delete(ownTokens[0]!);
      this.sessions.set(id, {
        ...(member && { member }),
        publicId: NodeCrypto.randomUUID(),
        created: now,
        absolute: now + 12 * 3600000,
        lastActivity: now,
      });
      return id;
    } finally {
      this.pending = false;
    }
  }
  client(company: string) {
    return this.db.prepare("SELECT digest FROM clients WHERE company=?").get(company)?.digest;
  }
  rotate(company: string, revoke: boolean) {
    if (!this.enabled) throw new Problem("Set a passphrase first.");
    if (revoke) {
      this.db.prepare("DELETE FROM clients WHERE company=?").run(company);
      return "";
    }
    const key = fresh();
    this.db.prepare("INSERT OR REPLACE INTO clients VALUES(?,?)").run(company, digest(key));
    return key;
  }
  canRead(company: string, authorization: string | undefined) {
    if (!authorization) return !this.enabled;
    return (
      this.enabled &&
      authorization.startsWith("Bearer ") &&
      digest(authorization.slice(7)) === this.client(company)
    );
  }
}

export function reportSnapshot(books: Books) {
  const company = { id: books.company?.id };
  // Only these built-in labels can leave Raven as text, even if a ledger key is missing.
  const publicAccounts = new Set([
    "Cash",
    "Bank",
    "Expenses",
    "Capital",
    "Other income",
    "Other assets",
    "Other liabilities",
    "Opening equity",
    "Receivables",
    "Payables",
    "Sales",
    "Purchases",
    "Input tax",
    "Output tax",
  ]);
  const custom = new Map(books.customAccounts?.map(({ name, id }) => [name, id]));
  const usedIds = new Set<string>();
  function accountRef(name: string) {
    if (publicAccounts.has(name)) return name;
    const id = custom.get(name);
    if (typeof id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))
      throw new Problem("Invalid ledger account.");
    usedIds.add(id);
    return id;
  }
  return {
    company,
    revision: books.revision,
    parties: books.parties.map(({ id }) => ({ id })),
    advances: (books.advances ?? []).map(
      ({ id, partyId, kind, date, amount, method, reversed, events }) => ({
        id,
        partyId,
        kind,
        date,
        amount,
        method,
        reversed,
        events: events.map((event) => ({
          id: event.id,
          type: event.type,
          date: event.date,
          amount: event.amount,
          reversed: event.reversed,
          ...(event.type === "apply" ? { invoiceId: event.invoiceId } : { method: event.method }),
        })),
      }),
    ),
    stockItems: books.stockItems.map(({ id, openingQty, reorderLevel }) => ({
      id,
      openingQty,
      reorderLevel,
    })),
    invoices: books.invoices.map(
      ({ id, partyId, status, kind, date, dueDate, total, paid, credited, items }) => ({
        company,
        id,
        partyId,
        status,
        kind,
        date,
        dueDate,
        total,
        paid,
        credited,
        items: items.map(({ itemId, quantity, rate }) => ({ itemId, quantity, rate })),
      }),
    ),
    notes: books.notes.map(({ invoiceId, kind, date, reversed, lines }) => ({
      invoiceId,
      kind,
      date,
      reversed,
      lines,
    })),
    quotations: books.quotations.map(
      ({ id, partyId, date, validUntil, status, total, invoiceId }) => ({
        company,
        id,
        partyId,
        date,
        validUntil,
        status,
        total,
        invoiceId,
      }),
    ),
    vouchers: books.vouchers.map(({ id, kind, date, lines, reversed }) => ({
      id,
      kind,
      date,
      lines: lines.map(({ account, debit, credit }) => ({
        account: accountRef(account),
        debit,
        credit,
      })),
      reversed,
    })),
    postings: books.postings.map(
      ({
        groupId,
        voucherId,
        advanceId,
        advanceEventId,
        reversesAdvanceId,
        invoiceId,
        partyId,
        date,
        account,
        debit,
        credit,
      }) => ({
        groupId,
        voucherId,
        advanceId,
        advanceEventId,
        reversesAdvanceId,
        invoiceId,
        partyId,
        date,
        account: accountRef(account),
        debit,
        credit,
      }),
    ),
    customAccountIds: [...usedIds],
  };
}
