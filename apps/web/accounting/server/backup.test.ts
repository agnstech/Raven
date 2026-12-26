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
import { emptyDetails, type Books, type Command } from "../books.ts";
import { backupBeforeUpgrade, dailyBackups, restore } from "./backup.ts";

NodeTest.test(
  "first launch preserves the old schema and uncheckpointed books before migration",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-upgrade-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    await backupBeforeUpgrade(dir);
    const path = NodePath.join(dir, "books.sqlite");
    const ledger = new Ledger(path);
    const original = ledger.execute({
      companyId: null,
      revision: 0,
      requestId: NodeCrypto.randomUUID(),
      command: {
        type: "createCompany",
        details: { ...emptyDetails, name: "Workshop" },
        prefix: "WS",
      },
    });
    ledger.close();
    const legacy = new NodeSqlite.DatabaseSync(path);
    try {
      legacy.exec("ALTER TABLE companies DROP COLUMN quotes");
      await backupBeforeUpgrade(dir);
    } finally {
      legacy.close();
    }
    const folder = NodePath.join(dir, "backups");
    const entries = NodeFS.readdirSync(folder);
    NodeAssert.equal(entries.length, 1);
    NodeAssert.match(entries[0]!, /^pre-upgrade-\d+\.sqlite$/);
    const copy = NodePath.join(folder, entries[0]!);
    const before = new NodeSqlite.DatabaseSync(copy, { readOnly: true });
    try {
      NodeAssert.equal(
        before.prepare("SELECT 1 FROM pragma_table_info('companies') WHERE name='quotes'").get(),
        undefined,
      );
    } finally {
      before.close();
    }
    const target = NodePath.join(dir, "restored");
    await restore(copy, target);
    const recovered = new Ledger(NodePath.join(target, "books.sqlite"));
    try {
      NodeAssert.deepEqual(recovered.read(null), original);
      await backupBeforeUpgrade(target);
      NodeAssert.equal(NodeFS.existsSync(NodePath.join(target, "backups")), false);
    } finally {
      recovered.close();
    }
  },
);

NodeTest.test(
  "an upgrade from the quotation release takes exactly one pre-order snapshot",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-before-orders-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const path = NodePath.join(dir, "books.sqlite");
    const ledger = new Ledger(path);
    try {
      ledger.execute({
        companyId: null,
        revision: 0,
        requestId: NodeCrypto.randomUUID(),
        command: {
          type: "createCompany",
          details: { ...emptyDetails, name: "Before orders" },
          prefix: "INV",
        },
      });
    } finally {
      ledger.close();
    }
    const legacy = new NodeSqlite.DatabaseSync(path);
    try {
      legacy.exec("DROP INDEX order_bill; DROP INDEX order_number;");
    } finally {
      legacy.close();
    }
    await backupBeforeUpgrade(dir);
    new Ledger(path).close();
    await backupBeforeUpgrade(dir);
    const folder = NodePath.join(dir, "backups");
    const snapshots = NodeFS.readdirSync(folder);
    NodeAssert.equal(snapshots.length, 1);
    const old = new NodeSqlite.DatabaseSync(NodePath.join(folder, snapshots[0]!), {
      readOnly: true,
    });
    try {
      NodeAssert.equal(
        old.prepare("SELECT name FROM sqlite_schema WHERE name='order_bill'").get(),
        undefined,
      );
      NodeAssert.equal(old.prepare("SELECT quotes FROM companies").get()?.quotes, 0);
    } finally {
      old.close();
    }
  },
);

NodeTest.test(
  "daily snapshots restore stock and reconciled vouchers from the WAL into a new directory",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "aara-recovery-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const ledger = new Ledger(NodePath.join(dir, "books.sqlite"));
    const backups = dailyBackups(dir, ledger);
    const day = new Date(2026, 0, 1);
    const folder = NodePath.join(dir, "backups");
    const first = NodePath.join(folder, "books-2026-01-01.sqlite");
    const execute = (books: Books | null, command: Command) =>
      ledger.execute({
        companyId: books?.company?.id ?? null,
        revision: books?.revision ?? 0,
        requestId: NodeCrypto.randomUUID(),
        command,
      });
    let snapshot: Books;
    try {
      await backups.run(day);
      NodeAssert.throws(() => NodeFS.readdirSync(folder), { code: "ENOENT" });
      const company = execute(null, {
        type: "createCompany",
        details: { ...emptyDetails, name: "Example" },
        prefix: "INV",
      });
      const stock = execute(company, {
        type: "saveStockItem",
        item: {
          name: "Cable",
          sku: "CB-01",
          unit: "pcs",
          openingQty: 10,
          reorderLevel: 2,
          rate: 1250,
          taxBps: 1800,
        },
      });
      const date = "2025-12-31";
      const posted = execute(stock, {
        type: "postVoucher",
        voucher: {
          kind: "transfer",
          date,
          memo: "Cash deposit",
          reference: "D1",
          lines: [
            { account: "Bank", debit: 12500, credit: 0 },
            { account: "Cash", debit: 0, credit: 12500 },
          ],
        },
      });
      const postingId = posted.postings.find((line) => line.account === "Bank")!.id;
      snapshot = execute(posted, {
        type: "reconcileBank",
        matches: [{ postingId, date, amount: 12500, description: "Deposit", reference: "D1" }],
      });
      await Promise.all([backups.run(day), backups.run(day)]);
      const bytes = NodeFS.readFileSync(first);
      NodeAssert.equal(backups.status().verified?.name, "books-2026-01-01.sqlite");
      NodeAssert.equal(backups.status().verified?.bytes, bytes.length);
      execute(snapshot, {
        type: "unreconcileBank",
        id: snapshot.reconciliations[0]!.id,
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
      const damaged = NodePath.join(folder, "books-2026-01-02.sqlite");
      NodeFS.writeFileSync(damaged, "incomplete");
      await backups.run(new Date(2026, 0, 2));
      NodeAssert.deepEqual(backups.status(), {
        failed: true,
        verified: undefined,
        unreadable: "books-2026-01-02.sqlite",
      });
      NodeAssert.equal(NodeFS.readFileSync(damaged, "utf8"), "incomplete");
      NodeFS.renameSync(damaged, damaged + ".damaged");
      await backups.run(new Date(2026, 0, 2), true);
      NodeAssert.equal(backups.status().failed, false);
      NodeAssert.equal(backups.status().verified?.name, "books-2026-01-02.sqlite");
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
      const recovered = restored.read(null);
      NodeAssert.deepEqual(recovered, snapshot);
      NodeAssert.equal(recovered.stockItems[0]!.sku, "CB-01");
      const match = recovered.reconciliations[0]!;
      const posting = recovered.postings.find((line) => line.id === match.postingId);
      NodeAssert.equal(posting?.voucherId, recovered.vouchers[0]!.id);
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
