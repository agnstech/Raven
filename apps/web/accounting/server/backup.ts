// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite service and its tests run directly under Node without an Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeCrypto from "node:crypto";
import { openBooksDatabase, liveEncryptionAvailable, type BooksDatabase } from "./booksDatabase.ts";
import { Problem, serializeBooks, type Ledger } from "./ledger.ts";
import type { LocalAccess, BackupProtection } from "./access.ts";
import { windowsProtection } from "./windowsProtection.ts";
import { decryptBackup, encryptSnapshot, validatePassphrase } from "./backupCipher.ts";

import { backupMirror, windowsDrive } from "./backupMirror.ts";

function validate(file: string) {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    validateSnapshot(db);
  } finally {
    db.close();
  }
}

function validateSnapshot(db: NodeSqlite.DatabaseSync) {
  db.exec("PRAGMA trusted_schema=OFF");
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
    .all();
  if (
    tables.map((row) => row.name).join() !== "audit,companies,entries" ||
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get() ||
    db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
    db.prepare("PRAGMA foreign_key_check").get()
  )
    throw new Error("Invalid Raven backup or damaged database");
  db.prepare(
    "SELECT request,digest,company,revision,action,target,created FROM audit LIMIT 0",
  ).get();
  if (
    db
      .prepare(
        "SELECT company,collection,id FROM entries WHERE NOT json_valid(data) OR collection NOT IN ('parties','invoices','payments','postings','logos','vouchers','reconciliations','stockItems','warehouses','quotations','orders','notes','customAccounts','advances','portalRecords')",
      )
      .get() ||
    db
      .prepare("SELECT id,revision,sales,purchases FROM companies WHERE NOT json_valid(profile)")
      .get()
  )
    throw new Error("Invalid Raven records");
}

export function inspectSnapshot(data: Buffer) {
  const wal = data[18] === 2 && data[19] === 2;
  try {
    const db = new NodeSqlite.DatabaseSync(":memory:");
    try {
      // Node 24.22 supports deserialize but the fork's older Node declarations omit it.
      if (!("deserialize" in db) || typeof db.deserialize !== "function")
        throw new Problem("Verification requires Node.js 24.22 or newer.", 503);
      // SQLite only accepts rollback mode for in-memory images. Standalone WAL
      // snapshots already contain every committed page, with no external journal.
      if (wal) data[18] = data[19] = 1;
      db.deserialize(data);
      db.exec("PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
      validateSnapshot(db);
      return {
        companies: Number(db.prepare("SELECT count(*) AS n FROM companies").get()?.n),
        auditEntries: Number(db.prepare("SELECT count(*) AS n FROM audit").get()?.n),
      };
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem("Raven decrypted the file, but its database failed the recovery checks.");
  } finally {
    // Keep the authenticated file intact for an on-disk restore.
    if (wal) data[18] = data[19] = 2;
  }
}

async function verifyEncrypted(path: string, passphrase: string) {
  const bytes = NodeFS.readFileSync(path);
  const data = await decryptBackup(bytes, passphrase);
  try {
    inspectSnapshot(data);
    return NodeCrypto.hash("sha256", bytes);
  } finally {
    data.fill(0);
  }
}

// Unlike a plain SQLite backup, never stage an unencrypted automatic copy on disk.
export async function encryptedSnapshot(
  reader: BooksDatabase,
  folder: string,
  name: string,
  passphrase: string,
  beforePublish?: () => void,
) {
  const bytes = await encryptSnapshot(passphrase, () => serializeBooks(reader));
  const stage = NodeFS.mkdtempSync(NodePath.join(folder, ".pending-"));
  try {
    const file = NodePath.join(stage, "snapshot.raven");
    NodeFS.writeFileSync(file, bytes, { flag: "wx", mode: 0o600, flush: true });
    const digest = await verifyEncrypted(file, passphrase);
    beforePublish?.();
    NodeFS.linkSync(file, NodePath.join(folder, name));
    return digest;
  } finally {
    NodeFS.rmSync(stage, { recursive: true, force: true });
  }
}

// Publish only a complete, checked file. A hard link fails if the destination exists.
async function publish(directory: string, name: string, write: (path: string) => Promise<unknown>) {
  const stage = NodeFS.mkdtempSync(NodePath.join(directory, ".pending-"));
  try {
    const file = NodePath.join(stage, "snapshot.sqlite");
    await write(file);
    validate(file);
    NodeFS.linkSync(file, NodePath.join(directory, name));
  } finally {
    NodeFS.rmSync(stage, { recursive: true, force: true });
  }
}

async function snapshot(folder: string, name: string, write: (file: string) => Promise<unknown>) {
  await publish(folder, name, async (file) => {
    await write(file);
    // The export must stand alone, even if the live books are in WAL mode.
    const copy = new NodeSqlite.DatabaseSync(file);
    try {
      copy.exec("PRAGMA journal_mode=DELETE");
    } finally {
      copy.close();
    }
  });
}

export async function backupBeforeUpgrade(
  directory: string,
  access?: LocalAccess,
  liveKey?: string,
) {
  const path = NodePath.join(directory, "books.sqlite");
  if (!NodeFS.existsSync(path)) return;
  const reader = openBooksDatabase(path, liveKey, true);
  try {
    const columns = reader.prepare("SELECT name FROM pragma_table_info('companies')").all();
    if (!columns.length) return;
    if (
      columns.some((column) => column.name === "quotes") &&
      reader
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='order_bill'")
        .get() &&
      reader
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='entry_pages'")
        .get() &&
      reader
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='advance_party'")
        .get() &&
      reader
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='portal_number'")
        .get() &&
      reader
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='index' AND name='invoice_fiscal_sequence'",
        )
        .get()
    )
      return;
    if (!reader.prepare("SELECT 1 FROM companies LIMIT 1").get()) return;
    const folder = NodePath.join(directory, "backups");
    NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const protection = access?.backupProtection();
    if (protection) {
      const passphrase = await windowsProtection.unprotect(protection.wrapped).catch(() => {
        throw new Error(
          "Cannot unlock the encrypted pre-upgrade backup. Run Raven under the Windows account that enabled encryption with PowerShell available. Upgrade stopped.",
        );
      });
      await encryptedSnapshot(reader, folder, "pre-upgrade-" + Date.now() + ".raven", passphrase);
      return;
    }
    if (!(reader instanceof NodeSqlite.DatabaseSync))
      throw new Error("Encrypted upgrade backup required.");
    await snapshot(folder, "pre-upgrade-" + Date.now() + ".sqlite", (file) =>
      NodeSqlite.backup(reader, file),
    );
  } finally {
    reader.close();
  }
}

function dailyName(now: Date, protection?: BackupProtection) {
  const day = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  // Rotation creates a fresh file even if another snapshot exists for today.
  return "books-" + day + (protection ? "-" + protection.generation + ".raven" : ".sqlite");
}

export function dailyBackups(
  directory: string,
  ledger: Ledger,
  access?: LocalAccess,
  secrets = windowsProtection,
  liveKey?: string,
  resolveDrive = windowsDrive,
) {
  const mirror = backupMirror(directory, resolveDrive);
  let destination = access?.backupMirror();
  let mirrored: { checked: number; name: string } | undefined;
  let mirrorFailed = false;
  let digest: string | undefined;
  const folder = NodePath.join(directory, "backups");
  let protection = access?.backupProtection();
  const liveSupported = !!access && secrets.supported && liveEncryptionAvailable();
  if (liveKey !== undefined && !protection) throw new Error("Encrypted backups required.");
  const reader = openBooksDatabase(NodePath.join(directory, "books.sqlite"), liveKey, true);
  const hasData = reader.prepare("SELECT 1 FROM companies LIMIT 1");
  let verified: { name: string; modified: number; bytes: number } | undefined;
  let failed = false;
  let unreadable: string | undefined;
  let pending: Promise<void> | undefined;

  function record(name: string) {
    const file = NodeFS.lstatSync(NodePath.join(folder, name));
    if (!file.isFile()) throw new Error("Unexpected daily backup file type");
    verified = { name, modified: file.mtimeMs, bytes: file.size };
    failed = false;
    unreadable = undefined;
  }

  async function check(now: Date, recheck: boolean) {
    if (!hasData.get()) return;
    unreadable = undefined;
    NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const name = dailyName(now, protection);
    const path = NodePath.join(folder, name);
    const file = NodeFS.lstatSync(path, { throwIfNoEntry: false });
    if (file) {
      if (
        !recheck &&
        !failed &&
        file.isFile() &&
        verified?.name === name &&
        verified.modified === file.mtimeMs &&
        verified.bytes === file.size
      )
        return;
      unreadable = name;
      if (!file.isFile()) throw new Error("Unexpected daily backup file type");
      if (protection) {
        const passphrase = await secrets.unprotect(protection.wrapped);
        digest = await verifyEncrypted(path, passphrase);
        const after = NodeFS.lstatSync(path);
        if (file.mtimeMs !== after.mtimeMs || file.size !== after.size || file.ino !== after.ino)
          throw new Error("Daily backup changed during verification");
      } else validate(path);
    } else if (protection) {
      const passphrase = await secrets.unprotect(protection.wrapped);
      digest = await encryptedSnapshot(reader, folder, name, passphrase);
    } else await snapshot(folder, name, (target) => ledger.backup(target));
    record(name);
  }
  async function syncMirror(force: boolean) {
    if (!destination) return;
    try {
      if (!protection || !verified || !digest || failed) throw new Error("No verified backup");
      const name = verified.name;
      const checked = await mirror.copy(destination, name, digest, force || mirrorFailed);
      mirrored = { checked, name };
      mirrorFailed = false;
    } catch {
      mirrorFailed = true;
    }
  }
  function attempt(now: Date, recheck: boolean) {
    return check(now, recheck)
      .catch(() => {
        failed = true;
        verified = undefined;
        console.error("Raven daily backup failed. Check backup settings and disk space.");
      })
      .then(() => syncMirror(recheck));
  }
  function run(now = new Date(), recheck = false) {
    return (pending ??= attempt(now, recheck).finally(() => {
      pending = undefined;
    }));
  }
  async function change(input: unknown, cookie: string | undefined) {
    if (!access) throw new Problem("Backup settings are unavailable.", 503);
    access.requireOwner(cookie);
    if (!input || typeof input !== "object" || !("action" in input) || !("generation" in input))
      throw new Problem("Choose a backup setting.");
    if (input.generation !== null && typeof input.generation !== "string")
      throw new Problem("Invalid backup settings version.");
    if (input.generation !== (protection?.generation ?? null))
      throw new Problem("Backup settings changed. Refresh Raven.", 409);
    if (input.action === "mirror") {
      if (!protection || !secrets.supported || !("drive" in input))
        throw new Problem("Enable Windows automatic backup encryption first.");
      if (!("previous" in input) || input.previous !== (destination?.drive ?? null))
        throw new Problem("Mirror settings changed. Refresh Raven.", 409);
      const drive = input.drive;
      if (drive !== null && (typeof drive !== "string" || !/^[A-Z]$/.test(drive)))
        throw new Problem("Choose a drive letter.");
      const next =
        drive === null
          ? undefined
          : {
              drive,
              volume: (
                await mirror.locate(drive).catch(() => {
                  throw new Problem("Connect a separate drive and check the drive letter.");
                })
              ).volume,
            };
      access.saveBackupMirror(next, cookie);
      destination = next;
      mirrored = undefined;
      mirrorFailed = false;
      if (next) await attempt(new Date(), true);
      return;
    }
    if (input.action === "disable" && protection) {
      if (destination) throw new Problem("Stop the backup mirror first.", 409);
      access.saveBackupProtection(undefined, cookie);
      protection = undefined;
      verified = undefined;
      await attempt(new Date(), true);
      return;
    }
    if (input.action !== "enable" || !("passphrase" in input) || !("confirmation" in input))
      throw new Problem("Choose automatic backup encryption and confirm a passphrase.");
    const passphrase = input.passphrase;
    validatePassphrase(passphrase);
    if (passphrase !== input.confirmation) throw new Problem("The passphrases do not match.");
    if (!secrets.supported) throw new Problem("Automatic encryption requires Windows.", 503);
    if (!hasData.get()) throw new Problem("Create a company first.", 409);
    const generation = NodeCrypto.randomBytes(16).toString("hex");
    try {
      const wrapped = await secrets.protect(passphrase);
      if ((await secrets.unprotect(wrapped)) !== passphrase)
        throw new Error("Windows verification failed.");
      access.requireOwner(cookie);
      const next = { generation, wrapped };
      const name = dailyName(new Date(), next);
      NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const nextDigest = await encryptedSnapshot(reader, folder, name, passphrase, () =>
        access.requireOwner(cookie),
      );
      access.saveBackupProtection(next, cookie);
      protection = next;
      digest = nextDigest;
      record(name);
      await syncMirror(true);
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem(
        "Could not enable automatic encryption. Check the Windows account, PowerShell, backup folder and free space.",
        503,
      );
    }
  }
  async function changeLive(input: unknown, cookie: string | undefined) {
    if (!access || !liveSupported)
      throw new Problem("Install the Windows build with live encryption.", 503);
    access.requireOwner(cookie);
    if (!protection || !hasData.get())
      throw new Problem("Create a company and enable encrypted automatic backups first.", 409);
    if (!input || typeof input !== "object" || !("action" in input) || !("generation" in input))
      throw new Problem("Choose a live encryption setting.");
    const current = access.liveProtection();
    if (input.generation !== (current?.generation ?? null))
      throw new Problem("Live encryption settings changed. Refresh and try again.", 409);
    const generation = NodeCrypto.randomBytes(16).toString("hex");
    if (input.action === "cancel" && current && current.state !== "on") {
      access.setLiveProtection(
        current.state === "encrypt" ? undefined : { ...current, state: "on", generation },
      );
      return;
    }
    if (input.action === "decrypt" && current?.state === "on") {
      access.setLiveProtection({ ...current, state: "decrypt", generation });
      return;
    }
    if (
      input.action !== "encrypt" ||
      current ||
      !("passphrase" in input) ||
      !("confirmation" in input)
    )
      throw new Problem("Choose live encryption and confirm the passphrase.");
    const passphrase = input.passphrase;
    validatePassphrase(passphrase);
    if (passphrase !== input.confirmation) throw new Problem("The passphrases do not match.");
    if (failed) throw new Problem("Verify the encrypted daily backup before continuing.", 409);
    const wrapped = await secrets.protect(passphrase);
    if ((await secrets.unprotect(wrapped)) !== passphrase)
      throw new Problem("Windows could not protect the live books passphrase.", 503);
    access.requireOwner(cookie);
    access.setLiveProtection({ state: "encrypt", generation, wrapped });
  }
  async function configure(input: unknown, cookie: string | undefined, live = false) {
    if (pending) throw new Problem("A backup is in progress. Try again shortly.", 409);
    const operation = live ? changeLive(input, cookie) : change(input, cookie);
    // Only the requesting owner receives a settings error, not timer or shutdown callers.
    pending = operation.catch(() => {});
    try {
      await operation;
    } finally {
      pending = undefined;
    }
  }
  const timer = setInterval(run, 60_000);
  timer.unref();
  return {
    run,
    configure,
    status: () => ({
      failed,
      verified,
      unreadable,
      supported: !!access && secrets.supported,
      generation: protection?.generation ?? null,
      ...(destination && {
        mirror: { drive: destination.drive, failed: mirrorFailed, verified: mirrored },
      }),
      ...(liveSupported && {
        live: {
          state: access?.liveProtection()?.state ?? "off",
          generation: access?.liveProtection()?.generation ?? null,
        },
      }),
    }),
    async stop() {
      clearInterval(timer);
      await pending;
      reader.close();
    },
  };
}

export async function restore(source: string, directory: string) {
  if (["-wal", "-journal", "-shm"].some((suffix) => NodeFS.existsSync(source + suffix)))
    throw new Error("Choose a standalone backup with no SQLite sidecar files");
  NodeFS.mkdirSync(directory, { mode: 0o700 });
  await publish(directory, "books.sqlite", async (file) =>
    NodeFS.copyFileSync(source, file, NodeFS.constants.COPYFILE_EXCL),
  );
}

if (import.meta.main) {
  const [, , command, source, directory] = process.argv;
  if (command !== "restore" || !source || !directory || process.argv.length !== 5)
    throw new Error("Usage: node backup.ts restore <backup.sqlite> <new-directory>");
  await restore(NodePath.resolve(source), NodePath.resolve(directory));
  console.log("Restored Raven books to", NodePath.resolve(directory));
}
