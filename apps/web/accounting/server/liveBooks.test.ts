// oxlint-disable effecttsgo/node-builtin-import -- Direct Windows service and offline recovery tests.
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { emptyDetails } from "../books.ts";
import { LocalAccess } from "./access.ts";
import { backupBeforeUpgrade, dailyBackups, inspectSnapshot } from "./backup.ts";
import { liveEncryptionAvailable, openBooksDatabase } from "./booksDatabase.ts";
import { Ledger } from "./ledger.ts";
import { cancelPendingLive, prepareLiveBooks } from "./liveBooks.ts";
import { decryptBackup } from "./protectedBackup.ts";
import { recover } from "./recover.ts";
import { windowsProtection } from "./windowsProtection.ts";
import { claimWorkspace } from "./workspace.ts";

NodeTest.test(
  "Windows live encryption preserves postings, backups and recovery across interrupted restarts",
  {
    skip:
      !windowsProtection.supported || !liveEncryptionAvailable()
        ? "Requires Windows and the packaged SQLite binding"
        : false,
  },
  async (t) => {
    const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-protection-"));
    const path = (name: string) => NodePath.join(folder, name);
    const file = path("books.sqlite");
    const access = new LocalAccess(path("access.sqlite"));
    let db = new Ledger(file);
    let backups = dailyBackups(folder, db, access);
    let closed = false;
    async function stop() {
      if (closed) return;
      await backups.stop();
      db.close();
      closed = true;
    }
    t.after(async () => {
      await stop();
      access.close();
      NodeFS.rmSync(folder, { recursive: true, force: true });
    });
    const owner = NodeCrypto.randomUUID();
    const secret = "Ledger ' परीक्षण " + NodeCrypto.randomUUID();
    const auto = NodeCrypto.randomUUID();
    const cookie = "raven_session=" + (await access.authenticate("enable", null, owner));
    const marker = "Synthetic business " + NodeCrypto.randomUUID();
    function create(name: string) {
      return db.execute({
        companyId: null,
        revision: 0,
        requestId: NodeCrypto.randomUUID(),
        command: {
          type: "createCompany",
          prefix: "INV",
          details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
        },
      });
    }
    const initial = create(marker);
    const companyId = initial.company!.id;
    const other = create("Second company").company!.id;
    const party = {
      companyId,
      revision: initial.revision,
      requestId: NodeCrypto.randomUUID(),
      command: { type: "saveParty", party: { ...emptyDetails, name: "Customer", role: "both" } },
    };
    const books = db.execute(party);
    const before = JSON.stringify(books);
    const second = JSON.stringify(db.read(other));
    const queue = { action: "encrypt", passphrase: secret, confirmation: secret, generation: null };
    const live = (action: string) =>
      backups.configure({ action, generation: backups.status().live?.generation }, cookie, true);
    await NodeAssert.rejects(backups.configure(queue, undefined, true), /Unlock/);
    await NodeAssert.rejects(backups.configure(queue, cookie, true), /automatic backups/);
    await backups.configure(
      { action: "enable", generation: null, passphrase: auto, confirmation: auto },
      cookie,
    );
    await NodeAssert.rejects(
      backups.configure({ ...queue, confirmation: auto }, cookie, true),
      /match/,
    );
    await backups.configure(queue, cookie, true);
    await NodeAssert.rejects(backups.configure(queue, cookie, true), /changed/);
    await NodeAssert.rejects(
      backups.configure({ action: "disable", generation: backups.status().generation }, cookie),
      /live encryption/,
    );
    await live("cancel");
    NodeAssert.equal(access.liveProtection(), undefined);
    await backups.configure(queue, cookie, true);
    await stop();
    NodeAssert.ok(NodeFS.readFileSync(file).includes(marker));
    const setting = access.liveProtection()!;
    access.setLiveProtection({ ...setting, wrapped: new Uint8Array([1]) });
    await NodeAssert.rejects(prepareLiveBooks(folder, access), /Windows/);
    NodeAssert.equal(access.liveProtection()?.state, "encrypt");
    await cancelPendingLive(folder, access, owner);
    NodeAssert.equal(await prepareLiveBooks(folder, access), undefined);
    access.setLiveProtection(setting);
    // Interrupt immediately after the verified file is renamed, before the access transaction.
    const interrupted = t.mock.method(access, "setLiveProtection", () => {
      throw new Error("Interrupted");
    });
    await NodeAssert.rejects(prepareLiveBooks(folder, access), /Interrupted/);
    interrupted.mock.restore();
    await NodeAssert.rejects(cancelPendingLive(folder, access, owner), /already changed/);
    const expected = String(access.conversionFingerprint());
    access.conversionFingerprint("invalid");
    await NodeAssert.rejects(prepareLiveBooks(folder, access), /verification/);
    access.conversionFingerprint(expected);
    const key = await prepareLiveBooks(folder, access);
    NodeAssert.equal(key, secret);
    NodeAssert.equal(access.liveProtection()?.state, "on");
    const backupFiles = () => NodeFS.readdirSync(path("backups"));
    const pre = backupFiles().find((name) => name.startsWith("pre-conversion-"));
    NodeAssert.ok(pre);
    const snapshot = await decryptBackup(
      NodeFS.readFileSync(NodePath.join(folder, "backups", pre)),
      auto,
    );
    NodeAssert.equal(inspectSnapshot(snapshot).companies, 2);
    NodeAssert.ok(snapshot.includes(marker));
    const encrypted = NodeFS.readFileSync(file);
    NodeAssert.ok(!encrypted.includes(marker) && !encrypted.includes("SQLite format 3"));
    NodeAssert.ok(!NodeFS.readFileSync(path("access.sqlite")).includes(secret));
    const plain = openBooksDatabase(file, undefined, true);
    try {
      NodeAssert.throws(() => plain.prepare("SELECT * FROM audit").get());
    } finally {
      plain.close();
    }
    const upgrade = openBooksDatabase(file, key);
    upgrade.exec("DROP INDEX portal_number");
    upgrade.close();
    await backupBeforeUpgrade(folder, access, key);
    NodeAssert.ok(backupFiles().some((name) => name.startsWith("pre-upgrade-")));
    db = new Ledger(file, key);
    backups = dailyBackups(folder, db, access, undefined, key);
    closed = false;
    NodeAssert.equal(JSON.stringify(db.execute(party)), before);
    NodeAssert.equal(JSON.stringify(db.read(other)), second);
    NodeAssert.throws(() => db.backup(path("plain.sqlite")), /encrypted backup/);
    NodeAssert.ok(!NodeFS.existsSync(path("plain.sqlite")));
    const date = "2026-04-01";
    const issue = {
      companyId,
      revision: books.revision,
      requestId: NodeCrypto.randomUUID(),
      command: {
        type: "saveInvoice",
        issue: true,
        invoice: {
          kind: "sale",
          partyId: books.parties[0]!.id,
          date,
          dueDate: date,
          reference: "",
          notes: marker,
          taxMode: "local",
          placeOfSupply: "Delhi",
          items: [{ description: "Parts", quantity: 2, rate: 125, taxBps: 1800 }],
        },
      },
    };
    const issued = db.execute(issue);
    const pay = {
      companyId,
      revision: issued.revision,
      requestId: NodeCrypto.randomUUID(),
      command: {
        type: "pay",
        payment: {
          invoiceId: issued.invoices[0]!.id,
          amount: 100,
          date,
          method: "bank",
          reference: "",
        },
      },
    };
    const paid = db.execute(pay);
    NodeAssert.throws(() => db.execute({ ...pay, requestId: NodeCrypto.randomUUID() }));
    const reversed = db.execute({
      companyId,
      revision: paid.revision,
      requestId: NodeCrypto.randomUUID(),
      command: { type: "reversePayment", id: paid.payments[0]!.id },
    });
    NodeAssert.ok(!NodeFS.readFileSync(file + "-wal").includes(marker));
    NodeAssert.equal(JSON.parse([...db.readJson(companyId)].join("")).revision, reversed.revision);
    NodeAssert.ok([...db.readJson(companyId, true)].join("").includes(marker));
    const after = JSON.stringify(reversed);
    await backups.run(new Date("2027-01-01"), true);
    NodeAssert.equal(backups.status().failed, false);
    const daily = backups.status().verified!.name;
    const fresh = await decryptBackup(
      NodeFS.readFileSync(NodePath.join(folder, "backups", daily)),
      auto,
    );
    NodeAssert.equal(inspectSnapshot(fresh).auditEntries, reversed.audit.length + 1);
    NodeAssert.ok(backupFiles().every((name) => name.endsWith(".raven")));
    await live("decrypt");
    await live("cancel");
    NodeAssert.equal(access.liveProtection()?.state, "on");
    await live("decrypt");
    await stop();
    const recovered = path("recovered.sqlite");
    const guard = claimWorkspace(folder);
    try {
      await NodeAssert.rejects(recover(folder, recovered, secret, true), /Cannot lock/);
    } finally {
      guard.close();
    }
    await NodeAssert.rejects(recover(folder, recovered, auto, true), /unlock/);
    NodeAssert.ok(!NodeFS.existsSync(recovered));
    await recover(folder, recovered, secret, true);
    function check(fileName: string) {
      const restored = new Ledger(fileName);
      try {
        NodeAssert.equal(JSON.stringify(restored.read(companyId)), after);
        NodeAssert.equal(JSON.stringify(restored.read(other)), second);
      } finally {
        restored.close();
      }
    }
    check(recovered);
    NodeAssert.equal(await prepareLiveBooks(folder, access), undefined);
    NodeAssert.equal(access.liveProtection(), undefined);
    check(file);
    NodeAssert.equal(backupFiles().filter((name) => name.startsWith("pre-conversion")).length, 2);
  },
);
