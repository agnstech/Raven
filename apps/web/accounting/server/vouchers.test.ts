import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails, type Books } from "../books.ts";
import { statementRows, trialBalance } from "../financialStatements.ts";
import { mergeVoucher } from "../voucherResult.ts";
import type { VoucherAccount, VoucherCommand, VoucherInput, VoucherKind } from "../vouchers.ts";
import { Ledger, Problem } from "./ledger.ts";

function request(books: Books | null, command: unknown) {
  return {
    companyId: books?.company?.id ?? null,
    revision: books?.revision ?? 0,
    requestId: NodeCrypto.randomUUID(),
    command,
  };
}

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const create = (name: string) =>
    ledger.execute(
      request(null, {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
        prefix: "INV",
      }),
    );
  return { ledger, books: create("Example"), create };
}

function entry(kind: VoucherKind, debit: VoucherAccount, credit: VoucherAccount): VoucherInput {
  return {
    kind,
    date: "2024-02-29",
    memo: "  Test entry  ",
    reference: "  R-1 ",
    lines: [
      { account: credit, debit: 0, credit: 125 },
      { account: debit, debit: 125, credit: 0 },
    ],
  };
}

function post(books: Books, voucher: VoucherInput) {
  return request(books, { type: "postVoucher", voucher } satisfies VoucherCommand);
}

NodeTest.test(
  "custom accounts retain their names in the ledger and roll up under their permanent report group",
  (t) => {
    const { ledger, books, create } = setup(t);
    let current = books;
    for (const [name, group] of [
      ["Office rent", "Expenses"],
      ["Deposit", "Other assets"],
      ["Loan", "Other liabilities"],
      ["Interest", "Other income"],
      ["Partners", "Capital"],
    ]) {
      current = ledger.execute(request(current, { type: "createAccount", name, group }));
    }
    const other = create("Other company");
    const rent = entry("expense", "Office rent", "Bank");
    NodeAssert.throws(() => ledger.execute(post(other, rent)), /valid voucher account/);
    for (const invalid of [
      entry("opening", "Loan", "Opening equity"),
      entry("opening", "Office rent", "Opening equity"),
      entry("expense", "Deposit", "Bank"),
    ])
      NodeAssert.throws(() => ledger.execute(post(current, invalid)), Problem);
    for (const item of [
      rent,
      entry("opening", "Deposit", "Opening equity"),
      entry("opening", "Opening equity", "Loan"),
      entry("opening", "Opening equity", "Partners"),
      entry("journal", "Bank", "Interest"),
    ]) {
      const saved = ledger.execute(post(current, item), true);
      NodeAssert.ok("kind" in saved);
      current = mergeVoucher(current, saved);
      NodeAssert.deepEqual(current, ledger.read(current.company!.id));
    }
    const period = { from: "", to: "" };
    const rows = statementRows(current.postings, period, "Balance sheet");
    NodeAssert.deepEqual(Object.fromEntries(rows), {
      Cash: 0n,
      Bank: 0n,
      Receivables: 0n,
      "Input tax": 0n,
      "Other assets": 125n,
      "Total assets": 125n,
      Payables: 0n,
      "Output tax": 0n,
      "Other liabilities": 125n,
      "Total liabilities": 125n,
      Capital: 125n,
      "Opening equity": -125n,
      "Cumulative profit / loss": 0n,
      "Total equity": 0n,
      "Total liabilities and equity": 125n,
    });
    const profit = Object.fromEntries(statementRows(current.postings, period, "Profit & loss"));
    NodeAssert.equal(profit["Other income"], 125n);
    NodeAssert.equal(profit.Expenses, 125n);
    NodeAssert.equal(trialBalance(current.postings, period).get("Office rent")?.closing, 125n);
    NodeAssert.throws(
      () => ledger.execute(post(current, entry("opening", "Deposit", "Opening equity"))),
      /already/,
    );
  },
);

NodeTest.test(
  "system accounts stay protected and archiving prevents only new custom entries",
  (t) => {
    const { ledger, books } = setup(t);
    const add = { type: "createAccount", name: "  Office   rent  ", group: "Expenses" };
    const created = ledger.execute(request(books, add));
    const account = created.customAccounts![0]!;
    NodeAssert.equal(account.name, "Office rent");
    for (const name of [
      "Office RENT",
      "Bank",
      "SALES",
      "Input tax",
      "Ｏｐｅｎｉｎｇ equity",
      "Rent\nnow",
      "+cmd",
      "",
    ]) {
      NodeAssert.throws(() => ledger.execute(request(created, { ...add, name })), Problem);
    }
    NodeAssert.throws(
      () => ledger.execute(request(created, { ...add, name: "Current", group: "Bank" })),
      Problem,
    );
    const expense = entry("expense", account.name, "Cash");
    const posted = ledger.execute(post(created, expense));
    const archive = { type: "setAccountArchived", id: account.id, archived: true };
    const archived = ledger.execute(request(posted, archive));
    NodeAssert.throws(() => ledger.execute(request(archived, add)), Problem);
    NodeAssert.throws(() => ledger.execute(post(archived, expense)), Problem);
    const reversed = ledger.execute(
      request(archived, { type: "reverseVoucher", id: posted.vouchers[0]!.id }),
    );
    NodeAssert.equal(
      Object.fromEntries(statementRows(reversed.postings, { from: "", to: "" }, "Profit & loss"))
        .Expenses,
      0n,
    );
    const restored = ledger.execute(request(reversed, { ...archive, archived: false }));
    NodeAssert.equal(ledger.execute(post(restored, expense)).vouchers.length, 2);
  },
);

NodeTest.test("voucher groups persist once with exact paise and no invoice or contact", (t) => {
  const { ledger, books } = setup(t);
  let current = books;
  const inputs: VoucherInput[] = [
    entry("capital", "Bank", "Capital"),
    entry("transfer", "Cash", "Bank"),
    entry("expense", "Expenses", "Cash"),
    entry("transfer", "Bank", "Cash"),
    {
      ...entry("journal", "Cash", "Other income"),
      lines: [
        { account: "Cash", debit: 25, credit: 0 },
        { account: "Other assets", debit: 100, credit: 0 },
        { account: "Other income", debit: 0, credit: 125 },
      ],
    },
  ];
  for (const input of inputs) {
    const save = post(current, input);
    const next = ledger.execute(save);
    NodeAssert.deepEqual(ledger.execute(save), next);
    NodeAssert.throws(() => ledger.execute(post(current, input)), { status: 409 });
    const voucher = next.vouchers.at(-1)!;
    NodeAssert.deepEqual(voucher, {
      ...input,
      id: voucher.id,
      memo: "Test entry",
      reference: "R-1",
    });
    const lines = next.postings.slice(current.postings.length);
    NodeAssert.deepEqual(
      lines.map(({ id: _id, ...line }) => line),
      input.lines.map((line) => ({
        ...line,
        voucherId: voucher.id,
        groupId: voucher.id,
        invoiceId: "",
        partyId: "",
        date: input.date,
        memo: voucher.memo,
      })),
    );
    current = next;
  }
  NodeAssert.equal(new Set(current.postings.map((p) => p.id)).size, current.postings.length);
  NodeAssert.deepEqual(ledger.read(null), current);
});

NodeTest.test(
  "only one live opening per company and account, with auditable reversal and replacement",
  (t) => {
    const { ledger, books, create } = setup(t);
    const opening = entry("opening", "Cash", "Opening equity");
    const posted = ledger.execute(post(books, opening));
    const id = posted.vouchers[0]!.id;
    const reverse = { type: "reverseVoucher", id } as const;
    const other = ledger.execute(post(create("Other"), opening));
    NodeAssert.throws(() => ledger.execute(request(other, reverse)), { status: 404 });
    NodeAssert.throws(
      () => ledger.execute(post(posted, { ...opening, date: "2024-03-01" })),
      /already/,
    );
    const second = ledger.execute(
      post(posted, entry("opening", "Opening equity", "Other liabilities")),
    );
    const undo = request(second, reverse);
    const reversed = ledger.execute(undo);
    NodeAssert.deepEqual(ledger.execute(undo), reversed);
    NodeAssert.deepEqual(
      reversed.audit.filter((event) => event.target === id).map((event) => event.action),
      ["postVoucher", "reverseVoucher"],
    );
    NodeAssert.deepEqual(reversed.vouchers[0], { ...posted.vouchers[0], reversed: true });
    NodeAssert.deepEqual(reversed.postings.slice(0, second.postings.length), second.postings);
    const offsets = reversed.postings.slice(second.postings.length);
    const groupId = offsets[0]!.groupId;
    NodeAssert.notEqual(groupId, id);
    NodeAssert.deepEqual(
      offsets.map(({ id: _id, ...line }) => line),
      posted.postings.map(({ id: _id, debit, credit, ...line }) => ({
        ...line,
        debit: credit,
        credit: debit,
        memo: "Reverse " + line.memo,
        groupId,
      })),
    );
    NodeAssert.throws(() => ledger.execute(request(reversed, reverse)), /already been reversed/);
    const corrected = ledger.execute(post(reversed, opening));
    NodeAssert.notEqual(corrected.vouchers.at(-1)!.id, id);
    NodeAssert.deepEqual(ledger.read(other.company!.id), other);
  },
);

NodeTest.test("a period lock protects both new entries and original-date reversals", (t) => {
  const { ledger, books } = setup(t);
  const input = entry("expense", "Expenses", "Cash");
  const posted = ledger.execute(post(books, input));
  const locked = ledger.execute(
    request(posted, { type: "setPeriodLock", through: input.date, reason: "Close February" }),
  );
  NodeAssert.throws(() => ledger.execute(post(locked, input)), /locked/);
  NodeAssert.throws(
    () => ledger.execute(request(locked, { type: "reverseVoucher", id: posted.vouchers[0]!.id })),
    /locked/,
  );
  NodeAssert.deepEqual(ledger.read(null), locked);
  const next = ledger.execute(post(locked, { ...input, date: "2024-03-01" }));
  NodeAssert.equal(next.vouchers.length, 2);
});

NodeTest.test(
  "malformed, unsafe, unbalanced and misclassified entries leave books unchanged",
  (t) => {
    const { ledger, books } = setup(t);
    const expense = entry("expense", "Expenses", "Bank");
    const [credit, debit] = expense.lines;
    const max = Number.MAX_SAFE_INTEGER;
    for (const voucher of [
      null,
      { ...expense, date: "0000-01-01" },
      { ...expense, date: "2025-02-29" },
      { ...expense, date: "9999-12-31" },
      { ...expense, memo: "   " },
      { ...expense, reference: "x".repeat(201) },
      { ...expense, kind: "other" },
      entry("transfer", "Bank", "Capital"),
      entry("expense", "Cash", "Expenses"),
      entry("capital", "Capital", "Bank"),
      entry("opening", "Expenses", "Opening equity"),
      entry("opening", "Cash", "Capital"),
      entry("opening", "Opening equity", "Bank"),
      entry("journal", "Cash", "Opening equity"),
      entry("journal", "Bank", "Bank"),
      {
        ...entry("opening", "Cash", "Opening equity"),
        lines: [
          { account: "Cash", debit: 100, credit: 0 },
          { account: "Bank", debit: 25, credit: 0 },
          { account: "Opening equity", credit: 125, debit: 0 },
        ],
      },
      ...[
        [],
        [credit, null],
        [credit, { ...debit, account: "Receivables" }],
        [credit, { ...debit, credit: 1, debit: 126 }],
        [credit, { ...debit, debit: 126 }],
        ...[0, -1, 1.5, "125", max + 1].map((amount) => [
          { ...credit, credit: amount },
          { ...debit, debit: amount },
        ]),
        [
          { ...debit, debit: max },
          { account: "Cash", debit: 1, credit: 0 },
          { ...credit, credit: max },
          { account: "Capital", debit: 0, credit: 1 },
        ],
      ].map((lines) => ({ ...expense, kind: "journal", lines })),
    ]) {
      NodeAssert.throws(
        () => ledger.execute(request(books, { type: "postVoucher", voucher })),
        Problem,
      );
    }
    NodeAssert.deepEqual(ledger.read(null), books);
  },
);
