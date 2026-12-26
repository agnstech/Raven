import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodeSqlite from "node:sqlite";

interface CipherDatabase {
  prepare(sql: string): Pick<NodeSqlite.StatementSync, "get" | "all" | "run" | "iterate">;
  exec(sql: string): void;
  close(): void;
  key(secret: Buffer): void;
  serialize(): Buffer;
  readonly inTransaction: boolean;
}

export type BooksDatabase = NodeSqlite.DatabaseSync | CipherDatabase;
const local = NodeModule.createRequire(import.meta.url);
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node service uses the matching native binding.
const arch = NodeOS.arch();
// oxlint-disable-next-line t3code/no-global-process-runtime -- The packaged driver is Windows-only.
const supported = NodeOS.platform() === "win32" && (arch === "x64" || arch === "arm64");
function binding() {
  if (!supported) throw new Error("Live encryption requires the Raven Windows build.");
  return local(`../node_modules/better-sqlite3-multiple-ciphers/lib/win32-${arch}.js`) as new (
    file: string,
    options: { readonly: boolean; fileMustExist: boolean },
  ) => CipherDatabase;
}

export function liveEncryptionAvailable() {
  try {
    const Driver = binding();
    const db = new Driver(":memory:", { readonly: false, fileMustExist: false });
    try {
      return !!db.prepare("SELECT sqlite3mc_version() AS version").get()?.version;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export function openBooksDatabase(
  file: string,
  passphrase?: string,
  readOnly = false,
): BooksDatabase {
  if (passphrase === undefined) return new NodeSqlite.DatabaseSync(file, { readOnly });
  if (!passphrase) throw new Error("Missing live books passphrase.");
  const Driver = binding();
  const db = new Driver(file, { readonly: readOnly, fileMustExist: true });
  const key = Buffer.from("raven-books-v1:" + passphrase, "utf8");
  try {
    db.exec("PRAGMA cipher='sqlcipher'");
    db.key(key);
    db.exec("PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON");
    db.prepare("SELECT count(*) FROM sqlite_schema").get();
    return db;
  } catch {
    db.close();
    throw new Error("Could not unlock the live books. Check the passphrase and database.");
  } finally {
    key.fill(0);
  }
}
