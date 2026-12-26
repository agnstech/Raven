// oxlint-disable effecttsgo/node-builtin-import -- Standalone Raven tests run directly under Node.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTest from "node:test";
import { emptyDetails } from "../books.ts";
import { Ledger, Problem } from "./ledger.ts";
import { createProtectedBackup } from "./protectedBackup.ts";
import { recover } from "./recover.ts";

const passphrase = "   orchard sail winter झील  ";

function fixture(t: NodeTest.TestContext) {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-test-"));
  const file = NodePath.join(directory, "books.sqlite");
  const ledger = new Ledger(file);
  t.after(() => {
    ledger.close();
    NodeFS.rmSync(directory, { recursive: true, force: true });
  });
  const source = NodePath.join(directory, "backup.raven");
  const destination = NodePath.join(directory, "recovered.sqlite");
  return { ledger, file, source, destination, directory };
}

NodeTest.test(
  "encrypted backups preserve WAL changes, randomize each export and never replace a file",
  async (t) => {
    const { ledger, source, destination } = fixture(t);
    const name = "Private trading company";
    const books = ledger.execute({
      requestId: "initial",
      companyId: null,
      revision: 0,
      command: { type: "createCompany", details: { ...emptyDetails, name }, prefix: "INV" },
    });
    const first = createProtectedBackup(ledger, passphrase);
    await NodeAssert.rejects(createProtectedBackup(ledger, passphrase), { status: 409 });
    const backup = await first;
    NodeAssert.equal(backup.includes("SQLite format 3"), false);
    NodeAssert.equal(backup.includes(name), false);
    NodeAssert.equal(backup.includes(passphrase), false);
    NodeAssert.notDeepEqual(await createProtectedBackup(ledger, passphrase), backup);

    NodeFS.writeFileSync(source, backup);
    NodeFS.writeFileSync(destination, "existing data");
    await NodeAssert.rejects(recover(source, destination, passphrase), /new output/);
    NodeAssert.equal(NodeFS.readFileSync(destination, "utf8"), "existing data");
    NodeFS.unlinkSync(destination);
    NodeFS.writeFileSync(destination + "-wal", "pending data");
    await NodeAssert.rejects(recover(source, destination, passphrase), /sidecars/);
    NodeFS.unlinkSync(destination + "-wal");
    await recover(source, destination, passphrase);
    const restored = new Ledger(destination);
    try {
      NodeAssert.deepEqual(restored.read(null), books);
    } finally {
      restored.close();
    }
    NodeAssert.deepEqual(NodeFS.readFileSync(source), backup);
  },
);

NodeTest.test(
  "invalid passphrases and unauthenticated input never produce a database",
  async (t) => {
    const { ledger, source, destination, directory } = fixture(t);
    for (const invalid of [null, {}, 12, "", "          x  ", "a".repeat(257), passphrase + "\n"]) {
      await NodeAssert.rejects(createProtectedBackup(ledger, invalid), Problem);
    }
    const backup = await createProtectedBackup(ledger, passphrase);
    NodeFS.writeFileSync(source, backup);
    const before = NodeFS.readdirSync(directory);
    await NodeAssert.rejects(
      recover(source, destination, passphrase.trim()),
      /Incorrect passphrase/,
    );
    for (const offset of [0, 12, 100, backup.length - 1]) {
      const changed = Buffer.from(backup);
      changed[offset] = changed[offset]! ^ 1;
      NodeFS.writeFileSync(source, changed);
      await NodeAssert.rejects(recover(source, destination, passphrase), /unsupported|damaged/);
    }
    NodeFS.writeFileSync(source, backup.subarray(0, 32));
    await NodeAssert.rejects(recover(source, destination, passphrase), /unsupported/);
    NodeAssert.deepEqual(NodeFS.readdirSync(directory), before);
  },
);

NodeTest.test("authenticated snapshots still have to pass Raven's SQLite checks", async (t) => {
  const { ledger, source, destination, file, directory } = fixture(t);
  const db = new NodeSqlite.DatabaseSync(file);
  try {
    db.exec("CREATE TABLE unexpected (value TEXT)");
  } finally {
    db.close();
  }
  NodeFS.writeFileSync(source, await createProtectedBackup(ledger, passphrase));
  const before = NodeFS.readdirSync(directory);
  await NodeAssert.rejects(recover(source, destination, passphrase), /Invalid Raven backup/);
  NodeAssert.deepEqual(NodeFS.readdirSync(directory), before);
});

NodeTest.test("the CLI refuses piped passphrases and extra arguments without echoing them", (t) => {
  const { source, destination } = fixture(t);
  const script = NodePath.join(import.meta.dirname, "recover.ts");
  for (const extra of [[], [passphrase]]) {
    const result = NodeChildProcess.spawnSync(
      process.execPath,
      [script, source, destination, ...extra],
      {
        encoding: "utf8",
        input: passphrase,
      },
    );
    NodeAssert.equal(result.status, 1);
    NodeAssert.match(result.stderr, extra.length ? /Usage/ : /interactive terminal/);
    NodeAssert.equal((result.stdout + result.stderr).includes(passphrase), false);
  }
  NodeAssert.equal(NodeFS.existsSync(destination), false);
});
