import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { mergeChanges } from "../changes.ts";
import type { VoucherLine } from "../vouchers.ts";
import { Ledger, Problem } from "./ledger.ts";

const date = "2024-04-01";
const cash = { account: "Cash", debit: 250000, credit: 0 };
const bank = { account: "Bank", debit: 125075, credit: 0 };
const capital = { account: "Capital", debit: 0, credit: 375075 };

function request(books: Books | null, command: Command) {
  return {
    companyId: books?.company?.id ?? null,
    revision: books?.revision ?? 0,
    requestId: NodeCrypto.randomUUID(),
    command,
  };
}

function importRows(...rows: VoucherLine[]): Extract<Command, { type: "importOpenings" }> {
  return { type: "importOpenings", date, rows };
}

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const initial = ledger.execute(
    request(null, {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Example Shop" },
      prefix: "INV",
    }),
  );
  function save(books: Books, command: Command) {
    return ledger.execute(request(books, command));
  }
  function reject(books: Books, command: Command, message: RegExp) {
    NodeAssert.throws(() => ledger.execute(request(books, command), "changes-v1"), {
      constructor: Problem,
      message,
    });
    NodeAssert.deepEqual(ledger.read(books.company!.id), books);
  }
  return { ledger, initial, save, reject };
}

NodeTest.test("an invalid middle row or duplicate last row rolls back the entire import", (t) => {
  const { initial, save, reject } = setup(t);
  reject(
    initial,
    importRows(cash, { ...bank, account: "Missing account" }, capital),
    /valid voucher account/,
  );
  reject(initial, importRows(cash, bank, capital, cash), /Cash already has an opening balance/);

  const corrected = save(initial, importRows(cash, bank, capital));
  NodeAssert.equal(corrected.vouchers.length, 3);
  NodeAssert.equal(corrected.postings.length, 6);
  NodeAssert.equal(corrected.revision, initial.revision + 1);
});

NodeTest.test("opening amounts must have one positive side in safe whole paise", (t) => {
  const { initial, reject } = setup(t);
  for (const [debit, credit] of [
    [0, 0],
    [-100, 0],
    [100.5, 0],
    [Number.MAX_SAFE_INTEGER + 1, 0],
    [Number.NaN, 0],
    [0, Number.POSITIVE_INFINITY],
    [100, 100],
  ] as const) {
    reject(initial, importRows(cash, { account: "Bank", debit, credit }), /whole paise/);
  }
});

NodeTest.test("opening imports respect the period lock through its final day", (t) => {
  const { initial, save, reject } = setup(t);
  const locked = save(initial, { type: "setPeriodLock", through: date, reason: "Reviewed books" });
  reject(locked, importRows(cash, capital), /locked through 2024-04-01/);

  const later = save(locked, { ...importRows(cash), date: "2024-04-02" });
  NodeAssert.equal(later.vouchers[0]?.date, "2024-04-02");
});

NodeTest.test("an existing manual opening blocks a later import and preserves prior books", (t) => {
  const { initial, save, reject } = setup(t);
  const existing = save(initial, {
    type: "postVoucher",
    voucher: {
      kind: "opening",
      date: "2024-03-31",
      memo: "Existing opening balance",
      reference: "",
      lines: [cash, { account: "Opening equity", debit: 0, credit: cash.debit }],
    },
  });

  reject(existing, importRows(bank, capital, cash), /Cash already has an opening balance/);
});

NodeTest.test("custom ledgers must be active and use the opening side of their group", (t) => {
  const { initial, save, reject } = setup(t);
  const liability = save(initial, {
    type: "createAccount",
    name: "Equipment loan",
    group: "Other liabilities",
  });
  const accounts = save(liability, {
    type: "createAccount",
    name: "Service fees",
    group: "Other income",
  });
  const loan = { account: "Equipment loan", debit: 0, credit: 250000 };
  reject(
    accounts,
    importRows(cash, { ...loan, debit: loan.credit, credit: 0 }),
    /credit opening liabilities/,
  );
  reject(
    accounts,
    importRows(cash, { ...loan, account: "Service fees" }),
    /credit opening liabilities/,
  );

  const archived = save(accounts, {
    type: "setAccountArchived",
    id: accounts.customAccounts![0]!.id,
    archived: true,
  });
  reject(archived, importRows(cash, loan), /valid voucher account/);
});

NodeTest.test("an import returns mergeable, grouped postings and can be retried safely", (t) => {
  const { ledger, initial, save } = setup(t);
  const assets = save(initial, { type: "createAccount", name: "Equipment", group: "Other assets" });
  const accounts = save(assets, {
    type: "createAccount",
    name: "Equipment loan",
    group: "Other liabilities",
  });
  const equipment = { account: "Equipment", debit: 125075, credit: 0 };
  const loan = { account: "Equipment loan", debit: 0, credit: 125075 };
  const rows = [equipment, loan];
  const batch = request(accounts, importRows(...rows));
  const changes = ledger.execute(batch, "changes-v1");
  NodeAssert.ok("kind" in changes && changes.kind === "changes-v1");
  NodeAssert.equal(changes.edits.length, 6);
  const imported = mergeChanges(accounts, changes);
  NodeAssert.deepEqual(imported, ledger.read(accounts.company!.id));
  NodeAssert.deepEqual(ledger.execute(batch, "changes-v1"), imported);
  NodeAssert.deepEqual(ledger.read(accounts.company!.id), imported);
  NodeAssert.equal(imported.revision, accounts.revision + 1);
  NodeAssert.equal(imported.audit.length, accounts.audit.length + 1);
  NodeAssert.equal(changes.event.action, "importOpenings");
  NodeAssert.equal(changes.event.target, accounts.company!.id);
  NodeAssert.match(changes.event.detail, /2 opening balances dated 2024-04-01/);
  NodeAssert.equal(imported.vouchers.length, 2);
  NodeAssert.equal(imported.postings.length, 4);
  NodeAssert.equal(new Set(imported.postings.map((posting) => posting.groupId)).size, 2);
  for (const [voucher, row, accountGroup] of [
    [imported.vouchers[0]!, equipment, "Other assets"],
    [imported.vouchers[1]!, loan, "Other liabilities"],
  ] as const) {
    const equity = { account: "Opening equity", debit: row.credit, credit: row.debit };
    NodeAssert.equal(voucher.kind, "opening");
    NodeAssert.equal(voucher.date, date);
    NodeAssert.deepEqual(voucher.lines, [row, equity]);
    const postings = imported.postings.filter((posting) => posting.voucherId === voucher.id);
    NodeAssert.ok(
      postings.every((posting) => posting.groupId === voucher.id && posting.date === date),
    );
    NodeAssert.deepEqual(
      postings.map(({ account, debit, credit, accountGroup }) => ({
        account,
        debit,
        credit,
        accountGroup,
      })),
      [
        { ...row, accountGroup },
        { ...equity, accountGroup: undefined },
      ],
    );
  }
});

NodeTest.test(
  "reversing an imported voucher cancels its postings and allows a replacement",
  (t) => {
    const { initial, save, reject } = setup(t);
    const imported = save(initial, importRows(cash));
    const original = imported.vouchers[0]!;
    const reversed = save(imported, { type: "reverseVoucher", id: original.id });
    NodeAssert.deepEqual(reversed.vouchers, [{ ...original, reversed: true }]);
    NodeAssert.deepEqual(reversed.postings.slice(0, 2), imported.postings);
    const corrections = reversed.postings.slice(2);
    NodeAssert.deepEqual(
      corrections.map(({ account, debit, credit, voucherId, date }) => ({
        account,
        debit,
        credit,
        voucherId,
        date,
      })),
      imported.postings.map(({ account, debit, credit, voucherId, date }) => ({
        account,
        debit: credit,
        credit: debit,
        voucherId,
        date,
      })),
    );
    NodeAssert.equal(corrections[0]!.groupId, corrections[1]!.groupId);
    NodeAssert.notEqual(corrections[0]!.groupId, imported.postings[0]!.groupId);

    const replacement = { ...cash, debit: 280000 };
    const reimported = save(reversed, importRows(replacement));
    NodeAssert.deepEqual(reimported.vouchers[0], { ...original, reversed: true });
    const newVoucher = reimported.vouchers[1]!;
    NodeAssert.notEqual(newVoucher.id, original.id);
    NodeAssert.deepEqual(newVoucher.lines[0], replacement);
    NodeAssert.equal(
      reimported.postings
        .filter(({ account }) => account === "Cash")
        .reduce((balance, { debit, credit }) => balance + debit - credit, 0),
      replacement.debit,
    );
    reject(reimported, importRows(cash), /Cash already has an opening balance/);
  },
);
