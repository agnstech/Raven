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
import { LocalAccess } from "./access.ts";
import { verifyProtectedBackup } from "./protectedBackup.ts";
import { windowsProtection } from "./windowsProtection.ts";

NodeTest.test(
  "rotation, restart and upgrades preserve every protected snapshot without plaintext fallback",
  { skip: !windowsProtection.supported && "Requires Windows account protection" },
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-auto-"));
    const folder = NodePath.join(dir, "backups");
    const file = NodePath.join(dir, "books.sqlite");
    const accessFile = NodePath.join(dir, "access.sqlite");
    const ledger = new Ledger(file);
    let access = new LocalAccess(accessFile);
    let backups = dailyBackups(dir, ledger, access);
    t.after(async () => {
      await backups.stop();
      access.close();
      ledger.close();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    });
    const cookie =
      "raven_session=" + (await access.authenticate("enable", undefined, NodeCrypto.randomUUID()));
    const orig = ledger.execute({
      companyId: null,
      revision: 0,
      requestId: "initial",
      command: {
        type: "createCompany",
        prefix: "ABC",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Raven Auto" },
      },
    });
    const first = "  मासिक खाते " + NodeCrypto.randomUUID() + "  ";
    const second = NodeCrypto.randomUUID();
    const rotate = (passphrase: string) =>
      backups.configure(
        {
          action: "enable",
          generation: backups.status().generation,
          passphrase,
          confirmation: passphrase,
        },
        cookie,
      );
    const current = () => NodePath.join(folder, backups.status().verified!.name);
    await rotate(first);
    const firstPath = current();
    const firstData = NodeFS.readFileSync(firstPath);
    ledger.execute({
      companyId: orig.company!.id,
      revision: orig.revision,
      requestId: "contact",
      command: {
        type: "saveParty",
        party: { ...emptyDetails, name: "Customer", role: "customer" },
      },
    });
    await rotate(second);
    const secondPath = current();
    NodeAssert.notEqual(firstPath, secondPath);
    NodeAssert.deepEqual(NodeFS.readFileSync(firstPath), firstData);
    NodeAssert.equal((await verifyProtectedBackup(firstData, first)).auditEntries, 1);
    await NodeAssert.rejects(verifyProtectedBackup(firstData, second));
    NodeAssert.equal(
      (await verifyProtectedBackup(NodeFS.readFileSync(secondPath), second)).auditEntries,
      2,
    );
    await backups.stop();
    access.close();
    access = new LocalAccess(accessFile);
    backups = dailyBackups(dir, ledger, access);
    const nextDay = new Date(2040, 0, 12);
    await Promise.all([backups.run(nextDay), backups.run(nextDay)]);
    NodeAssert.equal(NodeFS.readdirSync(folder).length, 3);
    const nextPath = current();
    NodeAssert.equal(
      (await verifyProtectedBackup(NodeFS.readFileSync(nextPath), second)).auditEntries,
      2,
    );
    NodeFS.writeFileSync(nextPath, "damaged");
    await backups.run(nextDay, true);
    NodeAssert.equal(backups.status().failed, true);
    NodeAssert.equal(backups.status().unreadable, NodePath.basename(nextPath));
    NodeAssert.equal(NodeFS.readFileSync(nextPath, "utf8"), "damaged");
    const legacy = new NodeSqlite.DatabaseSync(file);
    try {
      legacy.exec("DROP INDEX portal_number");
    } finally {
      legacy.close();
    }
    await backupBeforeUpgrade(dir, access);
    const upgrade = NodeFS.readdirSync(folder).find((x) => x.startsWith("pre-upgrade-"));
    NodeAssert.ok(upgrade?.endsWith(".raven"));
    NodeAssert.equal(
      (await verifyProtectedBackup(NodeFS.readFileSync(NodePath.join(folder, upgrade!)), second))
        .auditEntries,
      2,
    );
    await backups.stop();
    const db = new NodeSqlite.DatabaseSync(accessFile);
    try {
      db.exec("UPDATE backup_protection SET wrapped=zeroblob(128)");
    } finally {
      db.close();
    }
    backups = dailyBackups(dir, ledger, access);
    await backups.run(new Date(2040, 0, 13));
    NodeAssert.equal(backups.status().failed, true);
    NodeAssert.ok(backups.status().generation);
    await NodeAssert.rejects(backupBeforeUpgrade(dir, access));
    const files = NodeFS.readdirSync(folder);
    NodeAssert.equal(files.length, 4);
    NodeAssert.ok(files.every((x) => x.endsWith(".raven")));
  },
);

NodeTest.test(
  "locking during setup cancels the change and concurrent settings cannot overtake it",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-lock-"));
    const access = new LocalAccess();
    const ledger = new Ledger(NodePath.join(dir, "books.sqlite"));
    const passphrase = NodeCrypto.randomUUID();
    const backups = dailyBackups(dir, ledger, access, {
      supported: true,
      async protect() {
        return Buffer.from("wrapped");
      },
      async unprotect() {
        access.lock();
        return passphrase;
      },
    });
    t.after(async () => {
      await backups.stop();
      access.close();
      ledger.close();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    });
    const cookie =
      "raven_session=" + (await access.authenticate("enable", undefined, NodeCrypto.randomUUID()));
    ledger.execute({
      companyId: null,
      revision: 0,
      requestId: "initial",
      command: {
        type: "createCompany",
        prefix: "ABC",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Lock Test" },
      },
    });
    const settings = { action: "enable", generation: null, passphrase, confirmation: passphrase };
    await Promise.all([
      NodeAssert.rejects(backups.configure(settings, cookie), { status: 401 }),
      NodeAssert.rejects(backups.configure(settings, cookie), { status: 409 }),
    ]);
    NodeAssert.equal(backups.status().generation, null);
    NodeAssert.equal(access.backupProtection(), undefined);
    NodeAssert.equal(NodeFS.existsSync(NodePath.join(dir, "backups")), false);
  },
);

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
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Workshop" },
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
          details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Before orders" },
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
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Example" },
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
      const withWarehouse = execute(stock, { type: "saveWarehouse", name: "North" });
      const posted = execute(withWarehouse, {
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
        supported: false,
        generation: null,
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
      NodeAssert.equal(recovered.warehouses?.[0]?.name, "North");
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

NodeTest.test(
  "encrypted mirror pins the volume, retries and preserves conflicting files",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-mirror-"));
    const root = NodePath.join(dir, "simulated-drive");
    NodeFS.mkdirSync(root);
    const ledger = new Ledger(NodePath.join(dir, "books.sqlite"));
    const access = new LocalAccess(NodePath.join(dir, "access.sqlite"));
    const secrets = {
      supported: true,
      async protect(value: string) {
        return Buffer.from(value);
      },
      async unprotect(value: Uint8Array) {
        return Buffer.from(value).toString();
      },
    };
    const local = String(NodeFS.statSync(dir, { bigint: true }).dev);
    let volume = local;
    const resolve = async () => {
      if (!volume) throw new Error("Disconnected");
      return { root, volume };
    };
    const start = () => dailyBackups(dir, ledger, access, secrets, undefined, resolve);
    let backups = start();
    t.after(async () => {
      await backups.stop();
      ledger.close();
      access.close();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    });
    const cookie =
      "raven_session=" + (await access.authenticate("enable", undefined, NodeCrypto.randomUUID()));
    ledger.execute({
      companyId: null,
      revision: 0,
      requestId: "initial",
      command: {
        type: "createCompany",
        prefix: "ABC",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Mirror test" },
      },
    });
    const setting = { action: "mirror", generation: null, previous: null, drive: "E" };
    await NodeAssert.rejects(backups.configure(setting, cookie), /encryption/);
    const passphrase = NodeCrypto.randomUUID();
    await backups.configure(
      { action: "enable", generation: null, passphrase, confirmation: passphrase },
      cookie,
    );
    const generation = backups.status().generation;
    const input = { ...setting, generation };
    await NodeAssert.rejects(backups.configure(input, undefined));
    await NodeAssert.rejects(backups.configure(input, cookie), /separate drive/);
    await NodeAssert.rejects(backups.configure({ ...input, drive: "../" }, cookie));
    const serial = String(BigInt(local) + 1n);
    volume = serial;
    await backups.configure(input, cookie);
    const name = backups.status().verified!.name;
    const target = NodePath.join(root, "Raven Backups", name);
    const bytes = NodeFS.readFileSync(NodePath.join(dir, "backups", name));
    NodeAssert.deepEqual(NodeFS.readFileSync(target), bytes);
    NodeAssert.equal(backups.status().mirror?.verified?.name, name);
    await NodeAssert.rejects(
      backups.configure({ action: "disable", generation }, cookie),
      /mirror/,
    );
    await backups.stop();
    backups = start();
    volume = "";
    await backups.run();
    NodeAssert.equal(backups.status().mirror?.failed, true);
    NodeAssert.equal(backups.status().failed, false);
    NodeFS.unlinkSync(target);
    volume = String(BigInt(serial) + 1n);
    await backups.run();
    NodeAssert.equal(NodeFS.existsSync(target), false);
    volume = serial;
    await backups.run();
    NodeAssert.deepEqual(NodeFS.readFileSync(target), bytes);
    NodeAssert.equal(backups.status().mirror?.failed, false);
    NodeFS.writeFileSync(target, "damaged");
    await backups.run(undefined, true);
    NodeAssert.equal(backups.status().mirror?.failed, true);
    NodeAssert.equal(NodeFS.readFileSync(target, "utf8"), "damaged");
    const rotated = NodeCrypto.randomUUID();
    await backups.configure(
      { action: "enable", generation, passphrase: rotated, confirmation: rotated },
      cookie,
    );
    const newName = backups.status().verified!.name;
    NodeAssert.notEqual(newName, name);
    NodeAssert.equal(backups.status().mirror?.verified?.name, newName);
    const copy = NodeFS.readFileSync(NodePath.join(root, "Raven Backups", newName));
    NodeAssert.equal((await verifyProtectedBackup(copy, rotated)).companies, 1);
    await backups.configure(
      { ...input, generation: backups.status().generation, previous: "E", drive: null },
      cookie,
    );
    NodeAssert.equal(backups.status().mirror, undefined);
    NodeAssert.equal(NodeFS.readFileSync(target, "utf8"), "damaged");
  },
);
