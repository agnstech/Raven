// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite service and its tests run directly under Node without an Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import type { Ledger } from "./ledger.ts";

function validate(file: string) {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    validateSnapshot(db);
  } finally {
    db.close();
  }
}

export function validateSnapshot(db: NodeSqlite.DatabaseSync) {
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
        "SELECT company,collection,id FROM entries WHERE NOT json_valid(data) OR collection NOT IN ('parties','invoices','payments','postings','logos','vouchers','reconciliations','stockItems','quotations','orders','notes','customAccounts','advances','portalRecords')",
      )
      .get() ||
    db
      .prepare("SELECT id,revision,sales,purchases FROM companies WHERE NOT json_valid(profile)")
      .get()
  )
    throw new Error("Invalid Raven records");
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

export async function backupBeforeUpgrade(directory: string) {
  const path = NodePath.join(directory, "books.sqlite");
  if (!NodeFS.existsSync(path)) return;
  const reader = new NodeSqlite.DatabaseSync(path, { readOnly: true });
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
        .get()
    )
      return;
    if (!reader.prepare("SELECT 1 FROM companies LIMIT 1").get()) return;
    const folder = NodePath.join(directory, "backups");
    NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
    await snapshot(folder, "pre-upgrade-" + Date.now() + ".sqlite", (file) =>
      NodeSqlite.backup(reader, file),
    );
  } finally {
    reader.close();
  }
}

export function dailyBackups(directory: string, ledger: Ledger) {
  const folder = NodePath.join(directory, "backups");
  const reader = new NodeSqlite.DatabaseSync(NodePath.join(directory, "books.sqlite"), {
    readOnly: true,
  });
  const hasData = reader.prepare("SELECT 1 FROM companies LIMIT 1");
  let verified: { name: string; modified: number; bytes: number } | undefined;
  let failed = false;
  let unreadable: string | undefined;
  let pending: Promise<void> | undefined;
  async function check(now: Date, recheck: boolean) {
    const day = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    if (!hasData.get()) return;
    unreadable = undefined;
    NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const name = "books-" + day + ".sqlite";
    const path = NodePath.join(folder, name);
    if (NodeFS.existsSync(path)) {
      const file = NodeFS.lstatSync(path);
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
      validate(path);
      unreadable = undefined;
    } else await snapshot(folder, name, (file) => ledger.backup(file));
    const file = NodeFS.statSync(path);
    verified = { name, modified: file.mtimeMs, bytes: file.size };
    failed = false;
  }
  function run(now = new Date(), recheck = false) {
    return (pending ??= check(now, recheck)
      .catch((error) => {
        failed = true;
        verified = undefined;
        console.error("Raven daily backup failed", folder, error);
      })
      .finally(() => {
        pending = undefined;
      }));
  }
  const timer = setInterval(run, 60_000);
  timer.unref();
  return {
    run,
    status: () => ({ failed, verified, unreadable }),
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
