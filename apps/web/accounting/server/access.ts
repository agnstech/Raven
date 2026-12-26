import * as NodeCrypto from "node:crypto";
import * as NodeSqlite from "node:sqlite";
import type { Books } from "../books.ts";
import { idleMinutes, type AccessStatus } from "../idleLock.ts";
import { Problem } from "./ledger.ts";

const fresh = () => NodeCrypto.randomBytes(32).toString("base64url");
const digest = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
type Session = { absolute: number; lastActivity: number };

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

// Store owner verification data separately so downloaded books never grant access.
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
      CREATE TABLE IF NOT EXISTS clients (company TEXT PRIMARY KEY, digest TEXT NOT NULL);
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
  status(cookie: string | undefined): AccessStatus {
    const enabled = this.enabled;
    const now = Date.now();
    const session = this.validSession(this.session(cookie), now);
    return {
      enabled,
      locked: enabled && !session,
      idleMinutes: session ? this.minutes : 0,
      remainingMs: session ? this.deadline(session) - now : 0,
      canExtend: !!session && this.deadline(session) < session.absolute,
    };
  }
  updateIdle(cookie: string | undefined, action: "idle" | "activity", value: unknown) {
    const now = Date.now();
    const session = this.validSession(this.session(cookie), now);
    if (!this.enabled || !session) throw new Problem("Unlock Raven to continue.", 401);
    if (action === "idle") {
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
  ) {
    if (this.pending || this.retryAfter > Date.now())
      throw new Problem("Wait a moment before trying again.", 429);
    this.pending = true;
    try {
      const version = this.lockVersion;
      // Verifying and changing a passphrase can span a lock or an idle deadline.
      const checkAccess = () => {
        if (
          version !== this.lockVersion ||
          ((action === "change" || action === "disable") && !this.allowed(cookie))
        )
          throw new Problem("Unlock Raven to continue.", 401);
      };
      const row = this.db.prepare("SELECT salt, verifier FROM owner WHERE id=1").get();
      if ((action === "enable") === !!row)
        throw new Problem("Access settings changed. Refresh Raven.", 409);
      if (row) {
        const key = await derive(password, String(row.salt));
        checkAccess();
        if (!NodeCrypto.timingSafeEqual(key, row.verifier as Uint8Array)) {
          this.failures++;
          this.retryAfter = Date.now() + Math.min(30000, 250 * 2 ** Math.min(7, this.failures));
          throw new Problem("Incorrect passphrase.", 401);
        }
      }
      this.failures = 0;
      if (action === "disable") {
        this.db.exec(
          "BEGIN IMMEDIATE; DELETE FROM clients; DELETE FROM idle_policy; DELETE FROM owner; COMMIT;",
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
      const id = fresh();
      const now = Date.now();
      for (const key of this.sessions.keys()) this.validSession(key, now);
      if (this.sessions.size >= 32) this.sessions.delete(this.sessions.keys().next().value!);
      this.sessions.set(id, { absolute: now + 12 * 3600000, lastActivity: now });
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
  return {
    company,
    revision: books.revision,
    parties: books.parties.map(({ id }) => ({ id })),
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
      lines,
      reversed,
    })),
    postings: books.postings.map(
      ({ groupId, voucherId, invoiceId, partyId, date, account, debit, credit }) => ({
        groupId,
        voucherId,
        invoiceId,
        partyId,
        date,
        account,
        debit,
        credit,
      }),
    ),
  };
}
