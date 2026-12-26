// oxlint-disable effecttsgo/node-builtin-import -- Standalone Windows storage migration.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { LocalAccess } from "./access.ts";
import { encryptedSnapshot, inspectSnapshot } from "./backup.ts";
import { openBooksDatabase, type BooksDatabase } from "./booksDatabase.ts";
import { Ledger, serializeBooks } from "./ledger.ts";
import { windowsProtection } from "./windowsProtection.ts";

const columns = {
  companies: "rowid,id,profile,revision,sales,purchases,quotes",
  entries: "rowid,company,collection,id,data",
  audit: "rowid,request,digest,company,revision,action,target,detail,created",
};
const failure = () =>
  new Error(
    "Live books conversion failed verification. Keep the workspace and its backups for recovery.",
  );

function plainHeader(file: string, converting = true) {
  const stat = NodeFS.lstatSync(file);
  if (!stat.isFile() || stat.size < 512 || (converting && stat.nlink !== 1)) throw failure();
  const fd = NodeFS.openSync(file, "r");
  try {
    const header = Buffer.alloc(16);
    if (NodeFS.readSync(fd, header) !== header.length) throw failure();
    return header.equals(Buffer.from("SQLite format 3\0"));
  } finally {
    NodeFS.closeSync(fd);
  }
}

function fingerprint(db: BooksDatabase) {
  const hash = NodeCrypto.createHash("sha256");
  for (const [table, fields] of Object.entries(columns)) {
    // Earlier schemas may store the columns in a different order. Never drop extra data.
    const names = db
      .prepare(`PRAGMA table_xinfo(${table})`)
      .all()
      .map((row) => row.name)
      .sort();
    if (names.join() !== fields.split(",").slice(1).sort().join()) throw failure();
    hash.update(table);
    for (const row of db.prepare(`SELECT ${fields} FROM ${table} ORDER BY rowid`).iterate())
      hash.update(JSON.stringify(row) + "\n");
  }
  return hash.digest("hex");
}

function verify(file: string, passphrase: string | undefined, expected: unknown) {
  if (plainHeader(file) !== (passphrase === undefined)) throw failure();
  const db = openBooksDatabase(file, passphrase);
  try {
    if (
      db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get() ||
      fingerprint(db) !== expected
    )
      throw failure();
  } finally {
    db.close();
  }
}

function encryptCopy(source: string, file: string, passphrase: string) {
  NodeFS.writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  new Ledger(file, passphrase).close();
  const db = openBooksDatabase(file, passphrase);
  try {
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF");
    db.prepare("ATTACH DATABASE ? AS original KEY ''").run(source);
    db.exec("BEGIN");
    for (const [table, fields] of Object.entries(columns))
      db.exec(
        `INSERT INTO main.${table}(${fields}) SELECT ${fields} FROM original.${table} ORDER BY rowid`,
      );
    db.exec("COMMIT");
  } finally {
    db.close();
  }
}

function noSidecars(file: string) {
  if (["-wal", "-shm", "-journal"].some((suffix) => NodeFS.existsSync(file + suffix)))
    throw new Error(
      "Close other programs using these books before converting them. Do not delete SQLite journal files.",
    );
}

// Call only while holding the workspace lock, before opening the service or a daily backup reader.
export async function prepareLiveBooks(directory: string, access: LocalAccess) {
  const setting = access.liveProtection();
  const file = NodePath.join(directory, "books.sqlite");
  if (!setting) {
    if (NodeFS.statSync(file, { throwIfNoEntry: false })?.size && !plainHeader(file, false))
      throw new Error(
        "Unknown or encrypted books without live settings. Preserve this workspace and use offline recovery.",
      );
    return;
  }
  const protection = access.backupProtection();
  if (!access.enabled || !protection)
    throw new Error("Protected books require owner access and encrypted backups.");
  const plain = plainHeader(file);
  const key = await windowsProtection.unprotect(setting.wrapped).catch(() => {
    throw new Error(
      "Windows could not unlock the live books. Use the original Windows account or offline recovery.",
    );
  });
  if (setting.state === "on") {
    if (plain) throw failure();
    return key;
  }
  const encrypting = setting.state === "encrypt";
  const targetKey = encrypting ? key : undefined;
  if (plain !== encrypting) {
    // The process can stop between replacing the verified file and committing its new state.
    verify(file, targetKey, access.conversionFingerprint());
  } else {
    const backupKey = await windowsProtection.unprotect(protection.wrapped);
    const folder = NodePath.join(directory, "backups");
    NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const stage = NodeFS.mkdtempSync(NodePath.join(directory, ".live-"));
    const target = NodePath.join(stage, "next.sqlite");
    try {
      const db = openBooksDatabase(file, encrypting ? undefined : key);
      let expected: string;
      try {
        if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy !== 0) throw failure();
        await encryptedSnapshot(
          db,
          folder,
          "pre-conversion-" + NodeCrypto.randomUUID() + ".raven",
          backupKey,
        );
        expected = fingerprint(db);
        if (!encrypting) {
          const data = serializeBooks(db);
          try {
            NodeFS.writeFileSync(target, data, { flag: "wx", mode: 0o600, flush: true });
          } finally {
            data.fill(0);
          }
        }
      } finally {
        db.close();
      }
      if (encrypting) encryptCopy(file, target, key);
      verify(target, targetKey, expected);
      noSidecars(file);
      noSidecars(target);
      access.conversionFingerprint(expected);
      NodeFS.renameSync(target, file);
    } finally {
      NodeFS.rmSync(stage, { recursive: true, force: true });
    }
  }
  access.setLiveProtection(encrypting ? { ...setting, state: "on" } : undefined);
  return targetKey;
}

// Refuse cancellation after replacement, even if the process stopped before updating access.sqlite.
export async function cancelPendingLive(directory: string, access: LocalAccess, password: string) {
  await access.authenticate("unlock", password, undefined);
  const current = access.liveProtection();
  if (!current || current.state === "on")
    throw new Error("No live encryption change is scheduled.");
  if (plainHeader(NodePath.join(directory, "books.sqlite")) !== (current.state === "encrypt"))
    throw new Error("The file has already changed. Restart Raven to finish verification.");
  access.setLiveProtection(current.state === "encrypt" ? undefined : { ...current, state: "on" });
}

export function readProtectedBooks(directory: string, passphrase: string) {
  const file = NodePath.join(directory, "books.sqlite");
  if (plainHeader(file)) throw new Error("Choose an encrypted Raven workspace.");
  const db = openBooksDatabase(file, passphrase, true);
  try {
    const bytes = serializeBooks(db);
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    inspectSnapshot(data);
    return data;
  } finally {
    db.close();
  }
}
