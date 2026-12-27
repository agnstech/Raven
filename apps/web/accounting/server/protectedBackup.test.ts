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
import {
  createProtectedBackup,
  decryptBackup,
  restoreWorkspace,
  verifyProtectedBackup,
} from "./protectedBackup.ts";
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
      command: {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
        prefix: "INV",
      },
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
  const live = NodePath.join(directory, "live");
  NodeFS.mkdirSync(live);
  NodeFS.writeFileSync(source, backup);
  const before = NodeFS.readdirSync(directory);
  await NodeAssert.rejects(
    restoreWorkspace(backup, passphrase, live, () => {}),
    /failed the recovery checks/,
  );
  await NodeAssert.rejects(recover(source, destination, passphrase), /Invalid Raven backup/);
  NodeAssert.deepEqual(NodeFS.readdirSync(directory), before);
});

NodeTest.test(
  "each restore creates a separate sibling and leaves live and prior books intact",
  async (t) => {
    const { ledger, directory } = fixture(t);
    const books = ledger.execute({
      requestId: "initial",
      companyId: null,
      revision: 0,
      command: {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Orchard" },
        prefix: "INV",
      },
    });
    const backup = await createProtectedBackup(ledger, passphrase);
    const live = NodePath.join(directory, "live");
    NodeFS.mkdirSync(live);
    const liveFile = NodePath.join(live, "books.sqlite");
    const current = new Ledger(liveFile);
    const access = new LocalAccess();
    try {
      const cookie =
        "raven_session=" + (await access.authenticate("enable", undefined, passphrase));
      const requireOwner = () => access.requireOwner(cookie);
      const before = current.read(null);
      const liveBytes = NodeFS.readFileSync(liveFile);
      const files = NodeFS.readdirSync(directory);
      await NodeAssert.rejects(
        restoreWorkspace(backup, passphrase, "relative", requireOwner),
        /absolute/,
      );
      await NodeAssert.rejects(
        restoreWorkspace(backup, passphrase.trim(), live, requireOwner),
        /could not decrypt/,
      );
      const other = "raven_session=" + (await access.authenticate("unlock", passphrase, undefined));
      const pending = restoreWorkspace(backup, passphrase, live, () => access.requireOwner(other));
      access.revokeSession(cookie, access.sessionsFor(other)[0]!.id);
      await NodeAssert.rejects(pending, { status: 401 });
      NodeAssert.deepEqual(NodeFS.readdirSync(directory), files);

      const first = await restoreWorkspace(backup, passphrase, live, requireOwner);
      NodeAssert.equal(first.companies, 1);
      NodeAssert.equal(first.audit, 1);
      NodeAssert.equal(NodePath.dirname(first.directory), NodeFS.realpathSync.native(directory));
      NodeAssert.deepEqual(NodeFS.readdirSync(first.directory), ["books.sqlite"]);
      const file = NodePath.join(first.directory, "books.sqlite");
      NodeAssert.deepEqual(NodeFS.readFileSync(file), await decryptBackup(backup, passphrase));
      const restored = new Ledger(file);
      try {
        NodeAssert.deepEqual(restored.read(null), books);
      } finally {
        restored.close();
      }
      const previous = NodeFS.readFileSync(file);
      const second = await restoreWorkspace(backup, passphrase, live, requireOwner);
      NodeAssert.notEqual(second.directory, first.directory);
      NodeAssert.equal(NodePath.dirname(second.directory), NodePath.dirname(first.directory));
      NodeAssert.deepEqual(NodeFS.readdirSync(second.directory), ["books.sqlite"]);
      NodeAssert.deepEqual(NodeFS.readFileSync(file), previous);
      NodeAssert.deepEqual(NodeFS.readFileSync(liveFile), liveBytes);
      NodeAssert.deepEqual(current.read(null), before);
      NodeAssert.deepEqual(
        NodeFS.readdirSync(directory).sort(),
        [...files, NodePath.basename(first.directory), NodePath.basename(second.directory)].sort(),
      );
    } finally {
      access.close();
      current.close();
    }
  },
);

NodeTest.test(
  "only the owner can restore an encrypted backup, always to a new sibling workspace",
  async (t) => {
    const { ledger, directory } = fixture(t);
    ledger.execute({
      requestId: "initial",
      companyId: null,
      revision: 0,
      command: {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Private company" },
        prefix: "INV",
      },
    });
    const backup = await createProtectedBackup(ledger, passphrase);
    const live = new Ledger(":memory:");
    const before = live.read(null);
    const access = new LocalAccess();
    const workspaceDirectory = NodePath.join(directory, "live");
    NodeFS.mkdirSync(workspaceDirectory);
    const server = createApp(live, undefined, undefined, access, undefined, { workspaceDirectory });
    t.after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      access.close();
      live.close();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    NodeAssert.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port + "/api/";
    function send(headers: Record<string, string>, password = passphrase, path = "restore") {
      return fetch(url + path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/octet-stream" },
        body: new Blob([password, "\0", new Uint8Array(backup)]),
      });
    }
    const files = NodeFS.readdirSync(directory);
    NodeAssert.equal((await send({ "X-Aara": "1" })).status, 401);
    const session = await access.authenticate("enable", undefined, passphrase);
    const owner = { "X-Aara": "1", cookie: "raven_session=" + session };
    const authorization = "Bearer " + access.rotate("company", false);
    for (const path of ["verify-backup", "restore"]) {
      NodeAssert.equal((await send({ cookie: owner.cookie }, passphrase, path)).status, 403);
      NodeAssert.equal((await send({ "X-Aara": "1" }, passphrase, path)).status, 401);
      NodeAssert.equal((await send({ ...owner, authorization }, passphrase, path)).status, 401);
      NodeAssert.equal((await send(owner, passphrase.trim(), path)).status, 400);
    }
    const response = await send(owner, passphrase, "verify-backup");
    NodeAssert.equal(response.status, 200);
    NodeAssert.deepEqual(await response.json(), { companies: 1, auditEntries: 1 });
    NodeAssert.deepEqual(NodeFS.readdirSync(directory), files);
    const restored = await send(owner);
    NodeAssert.equal(restored.status, 200);
    const result = await restored.json();
    NodeAssert.deepEqual(result, { directory: result.directory, companies: 1, audit: 1 });
    NodeAssert.equal(NodePath.dirname(result.directory), NodeFS.realpathSync.native(directory));
    NodeAssert.match(NodePath.basename(result.directory), /^Raven-restored-/);
    NodeAssert.deepEqual(NodeFS.readdirSync(result.directory), ["books.sqlite"]);
    NodeAssert.deepEqual(NodeFS.readdirSync(workspaceDirectory), []);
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
