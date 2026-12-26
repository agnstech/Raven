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
import { LocalAccess } from "./access.ts";
import { createApp } from "./http.ts";
import { createProtectedBackup, verifyProtectedBackup } from "./protectedBackup.ts";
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
  const backup = await createProtectedBackup(ledger, passphrase);
  await NodeAssert.rejects(verifyProtectedBackup(backup, passphrase), /failed the recovery checks/);
  NodeFS.writeFileSync(source, backup);
  const before = NodeFS.readdirSync(directory);
  await NodeAssert.rejects(recover(source, destination, passphrase), /Invalid Raven backup/);
  NodeAssert.deepEqual(NodeFS.readdirSync(directory), before);
});

NodeTest.test(
  "owner can check a different encrypted database without replacing current books",
  async (t) => {
    const { ledger } = fixture(t);
    ledger.execute({
      requestId: "initial",
      companyId: null,
      revision: 0,
      command: {
        type: "createCompany",
        details: { ...emptyDetails, name: "Private company" },
        prefix: "INV",
      },
    });
    const backup = await createProtectedBackup(ledger, passphrase);
    const live = new Ledger(":memory:");
    const before = live.read(null);
    const access = new LocalAccess();
    const server = createApp(live, undefined, undefined, access);
    t.after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      access.close();
      live.close();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    NodeAssert.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port + "/api/verify-backup";
    const session = await access.authenticate("enable", undefined, passphrase);
    const owner = { "X-Aara": "1", cookie: "raven_session=" + session };
    function send(headers: Record<string, string>, password = passphrase) {
      return fetch(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/octet-stream" },
        body: new Blob([password, "\0", new Uint8Array(backup)]),
      });
    }
    NodeAssert.equal((await send({})).status, 403);
    NodeAssert.equal((await send({ "X-Aara": "1" })).status, 401);
    NodeAssert.equal((await send({ ...owner, authorization: "Bearer fake" })).status, 401);
    NodeAssert.equal((await send(owner, passphrase.trim())).status, 400);
    const response = await send(owner);
    NodeAssert.equal(response.status, 200);
    NodeAssert.deepEqual(await response.json(), { companies: 1, auditEntries: 1 });
    NodeAssert.deepEqual(live.read(null), before);
  },
);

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
