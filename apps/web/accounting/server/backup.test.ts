// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite service and its tests run directly under Node without an Effect runtime.
import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeSqlite from "node:sqlite";
import { Ledger } from "./ledger.ts";
import { emptyDetails } from "../books.ts";
import { dailyBackups, restore } from "./backup.ts";

NodeTest.test(
  "daily snapshots include committed WAL records and restore only into a new directory",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "aara-recovery-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const ledger = new Ledger(NodePath.join(dir, "books.sqlite"));
    const backups = dailyBackups(dir, ledger);
    const day = new Date(2026, 0, 1);
    const folder = NodePath.join(dir, "backups");
    const first = NodePath.join(folder, "books-2026-01-01.sqlite");
    try {
      await backups.run(day);
      NodeAssert.throws(() => NodeFS.readdirSync(folder), { code: "ENOENT" });
      const books = ledger.execute({
        companyId: null,
        revision: 0,
        requestId: NodeCrypto.randomUUID(),
        command: {
          type: "createCompany",
          details: { ...emptyDetails, name: "Example" },
          prefix: "INV",
        },
      });
      await Promise.all([backups.run(day), backups.run(day)]);
      const bytes = NodeFS.readFileSync(first);
      ledger.execute({
        companyId: books.company?.id,
        revision: books.revision,
        requestId: NodeCrypto.randomUUID(),
        command: { type: "saveParty", party: { ...emptyDetails, name: "Contact", role: "both" } },
      });
      await backups.run(day);
      NodeAssert.deepEqual(NodeFS.readFileSync(first), bytes);
      const restart = dailyBackups(dir, ledger);
      try {
        await restart.run(day);
      } finally {
        await restart.stop();
      }
      NodeAssert.deepEqual(NodeFS.readdirSync(folder), ["books-2026-01-01.sqlite"]);
      NodeAssert.deepEqual(NodeFS.readFileSync(first), bytes);
      await backups.run(new Date(2026, 0, 2));
      NodeAssert.equal(NodeFS.readdirSync(folder).length, 2);
    } finally {
      await backups.stop();
      ledger.close();
    }
    const target = NodePath.join(dir, "restored");
    NodeChildProcess.execFileSync(process.execPath, [
      NodePath.join(import.meta.dirname, "backup.ts"),
      "restore",
      first,
      target,
    ]);
    await NodeAssert.rejects(restore(first, target), { code: "EEXIST" });
    const restored = new Ledger(NodePath.join(target, "books.sqlite"));
    try {
      NodeAssert.equal(restored.read(null).company?.name, "Example");
      NodeAssert.equal(restored.read(null).parties.length, 0);
    } finally {
      restored.close();
    }
    const other = NodePath.join(dir, "other.sqlite");
    new NodeSqlite.DatabaseSync(other).close();
    await NodeAssert.rejects(restore(other, NodePath.join(dir, "wrong")));
    NodeFS.writeFileSync(other, "garbage");
    const bad = NodePath.join(dir, "bad");
    await NodeAssert.rejects(restore(other, bad));
    NodeAssert.deepEqual(NodeFS.readdirSync(bad), []);
  },
);
