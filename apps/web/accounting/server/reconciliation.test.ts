import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { matchTarget, parseStatement, reviewStatement, type BankMatch } from "../reconciliation.ts";
import { Ledger, Problem } from "./ledger.ts";

const date = "2024-02-29";
const receipt = { date, description: "Transfer", reference: "R1", amount: 101 };
const transfer = {
  type: "postVoucher",
  voucher: {
    kind: "transfer",
    date,
    memo: "Transfer to Bank",
    reference: "R1",
    lines: [
      { account: "Bank", debit: 101, credit: 0 },
      { account: "Cash", debit: 0, credit: 101 },
    ],
  },
} satisfies Command;

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const execute = (books: Books | null, command: Command) =>
    ledger.execute({
      companyId: books?.company?.id ?? null,
      revision: books?.revision ?? 0,
      requestId: NodeCrypto.randomUUID(),
      command,
    });
  const create = (name: string) =>
    execute(
      execute(null, {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
        prefix: "INV",
      }),
      transfer,
    );
  const reconcile = (books: Books, ...matches: BankMatch[]) =>
    execute(books, { type: "reconcileBank", matches });
  return { ledger, execute, create, reconcile, books: create("Example") };
}

NodeTest.test(
  "statement credits are incoming paise and debits are outgoing, including quoted amounts",
  () => {
    const rows = parseStatement(
      '\uFEFFDate,Narration,Debit,Credit,Reference\r\n29/02/2024,"A, ""B""",0,"1,23,456.07",001\r\n2024-02-29,Fee,0.01,,002\r\n',
    );
    NodeAssert.deepEqual(rows, [
      { date, description: 'A, "B"', reference: "001", amount: 12345607 },
      { date, description: "Fee", reference: "002", amount: -1 },
    ]);
    NodeAssert.deepEqual(parseStatement("Description,Amount,Date\nCharge,-1.2,2024-02-29"), [
      { date, description: "Charge", reference: "", amount: -120 },
    ]);
  },
);

NodeTest.test("reject malformed or duplicated rows before offering any matches", () => {
  for (const invalid of [
    "2023-02-29,Invalid day,1,",
    "2024-02-29,Both,1,2",
    "2024-02-29,Negative,-1,",
    "2024-02-29,Precision,,2.001",
    "2024-02-29,Huge,,90071992547409.92",
    "2024-02-29,Comma,,1,000",
    '2024-02-29,"Unclosed,,1',
    "29/02/2024,Transfer,,1.01",
  ])
    NodeAssert.throws(() =>
      parseStatement("Date,Description,Debit,Credit\n2024-02-29,Transfer,,1.01\n" + invalid),
    );
  NodeAssert.throws(() =>
    parseStatement("Date,Description,Debit,Credit,Amount\n2024-02-29,A,0,1,-1"),
  );
});

NodeTest.test(
  "suggest only one-to-one matches, leaving ties on either side for explicit selection",
  (t) => {
    const { books, execute, reconcile } = setup(t);
    const second = { ...receipt, reference: "R2" };
    const rows = [receipt, second];
    const one = reviewStatement(books, rows);
    NodeAssert.equal(one.open.length, 1);
    NodeAssert.ok(one.preview.every((r) => !r.suggestion && r.candidates.length === 1));
    const more = execute(books, transfer);
    const ambiguous = reviewStatement(more, [receipt]).preview[0]!;
    NodeAssert.equal(ambiguous.suggestion, undefined);
    NodeAssert.equal(ambiguous.candidates.length, 2);
    const matched = reconcile(more, { ...second, postingId: ambiguous.candidates[1]!.id });
    const review = reviewStatement(matched, rows);
    NodeAssert.equal(review.preview[0]!.suggestion?.id, ambiguous.candidates[0]!.id);
    NodeAssert.equal(review.preview[1]!.match?.id, matched.reconciliations[0]!.id);
    NodeAssert.throws(
      () => reconcile(matched, { ...second, postingId: ambiguous.candidates[0]!.id }),
      Problem,
    );
  },
);

NodeTest.test(
  "match and undo scope to one company and preserve original and reversal lines independently",
  (t) => {
    const { books, ledger, create, execute, reconcile } = setup(t);
    const other = create("Other");
    const first = { ...receipt, postingId: books.postings[0]!.id };
    NodeAssert.throws(() => reconcile(other, first), Problem);
    const saved = reconcile(books, first);
    const original = saved.reconciliations[0]!;
    const reversed = execute(saved, { type: "reverseVoucher", id: books.vouchers[0]!.id });
    const refund = { ...receipt, amount: -101, description: "Reversal" };
    const review = reviewStatement(reversed, [receipt, refund]);
    NodeAssert.equal(review.preview[0]!.match?.id, original.id);
    const reversal = review.preview[1]!.suggestion!;
    NodeAssert.equal(reversal.credit, 101);
    const both = reconcile(reversed, { ...refund, postingId: reversal.id });
    NodeAssert.deepEqual(ledger.read(books.company!.id).reconciliations, [
      original,
      both.reconciliations[1],
    ]);
    NodeAssert.deepEqual(both.postings, reversed.postings);
    const undo = { type: "unreconcileBank", id: original.id } as const;
    NodeAssert.throws(() => execute(other, undo), Problem);
    const undone = execute(both, undo);
    NodeAssert.deepEqual(undone.postings, reversed.postings);
    NodeAssert.deepEqual(undone.reconciliations, [both.reconciliations[1]]);
    NodeAssert.equal(
      reviewStatement(undone, [receipt]).preview[0]!.suggestion?.id,
      first.postingId,
    );
    NodeAssert.throws(() => execute(undone, undo), Problem);
    NodeAssert.deepEqual(ledger.read(other.company!.id).reconciliations, []);
  },
);

NodeTest.test(
  "reject an entire batch on invalid input, mismatched directions, or reused entries",
  (t) => {
    const { books, ledger, execute, reconcile } = setup(t);
    const more = execute(books, transfer);
    const first = { ...receipt, postingId: more.postings[0]!.id };
    const second = { ...receipt, reference: "R2", postingId: more.postings[2]!.id };
    for (const invalid of [
      { ...second, postingId: more.postings[1]!.id, amount: -101 },
      { ...second, date: "2024-02-28" },
      { ...second, amount: -101 },
      { ...second, amount: 102 },
      { ...second, description: "" },
      { ...second, reference: first.reference },
      { ...second, postingId: first.postingId },
    ])
      NodeAssert.throws(() => reconcile(more, first, invalid), Problem);
    NodeAssert.deepEqual(ledger.read(more.company!.id), more);
    const saved = reconcile(more, first, second);
    NodeAssert.equal(saved.reconciliations.length, 2);
    NodeAssert.throws(() => reconcile(saved, { ...first, reference: "R3" }), Problem);
  },
);

for (const kind of ["sale", "purchase"] as const) {
  NodeTest.test(`match and reopen one bank movement across two ${kind} documents`, (t) => {
    const { books, execute, reconcile, ledger } = setup(t);
    let issued = execute(books, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Contact", role: "both" },
    });
    const partyId = issued.parties[0]!.id;
    for (const reference of ["INV-A", "INV-B"]) {
      issued = execute(issued, {
        type: "saveInvoice",
        issue: true,
        invoice: {
          kind,
          partyId,
          date,
          dueDate: date,
          reference,
          notes: "",
          items: [{ description: "Item", quantity: 1, rate: 1000, taxBps: 0 }],
        },
      });
    }
    const payment = {
      type: "allocatePayment",
      kind,
      partyId,
      date,
      method: "bank",
      reference: "UTR",
      amount: 503,
      allocations: [
        { invoiceId: issued.invoices[0]!.id, amount: 301 },
        { invoiceId: issued.invoices[1]!.id, amount: 202 },
      ],
    } satisfies Command;
    const paid = execute(issued, payment);
    const sign = kind === "sale" ? 1 : -1;
    const row = { ...receipt, amount: sign * 503 };
    const review = reviewStatement(paid, [row, { ...row, amount: sign * 301 }]);
    NodeAssert.equal(review.open.length, 2); // The initial transfer and one payment.
    NodeAssert.equal(review.preview[1]!.candidates.length, 0);
    const suggestion = review.preview[0]!.suggestion!;
    const match = { ...row, ...matchTarget(suggestion) };
    const [first, second] = paid.postings.filter((p) => p.account === "Bank" && p.invoiceId);
    NodeAssert.deepEqual(match.postingIds, [first!.id, second!.id]);
    const more = execute(paid, payment);
    const tied = reviewStatement(more, [row]).preview[0]!;
    NodeAssert.equal(tied.suggestion, undefined);
    NodeAssert.equal(tied.candidates.length, 2);
    const another = tied.candidates[1]!;
    for (const invalid of [
      { ...match, date: "2024-02-28" },
      { ...match, amount: -row.amount },
      { ...match, amount: row.amount + 1 },
      { ...row, amount: sign * 301, postingId: first!.id },
      { ...row, amount: sign * 202, postingId: second!.id },
      { ...match, postingIds: [first!.id] },
      { ...match, postingIds: [first!.id, first!.id] },
      { ...match, postingIds: [first!.id, another.allocations![1]!.id] },
    ])
      NodeAssert.throws(() => reconcile(more, invalid), Problem);
    const duplicate = { ...match, reference: "R2" };
    NodeAssert.throws(() => reconcile(more, match, duplicate), Problem);
    NodeAssert.deepEqual(ledger.read(more.company!.id), more);
    const saved = reconcile(more, match);
    const stored = saved.reconciliations[0]!;
    NodeAssert.deepEqual(stored, { ...match, id: stored.id });
    NodeAssert.deepEqual(saved.postings, more.postings);
    const after = reviewStatement(saved, [row, duplicate]);
    NodeAssert.equal(after.open.length, 2);
    NodeAssert.equal(after.preview[0]!.match?.id, stored.id);
    NodeAssert.equal(after.preview[1]!.suggestion?.id, another.id);
    NodeAssert.throws(() => reconcile(saved, duplicate), Problem);
    for (const part of paid.payments)
      NodeAssert.throws(
        () => execute(saved, { type: "reversePayment", id: part.id }),
        /Undo the bank match/,
      );
    const undone = execute(saved, { type: "unreconcileBank", id: stored.id });
    NodeAssert.deepEqual(reviewStatement(undone, [row]).preview[0]!.candidates, tied.candidates);
    const corrected = execute(undone, { type: "reversePayment", id: paid.payments[0]!.id });
    const remainder = { ...row, amount: sign * 202 };
    const offset = { ...row, amount: -sign * 301 };
    const current = reviewStatement(corrected, [row, remainder, offset]);
    NodeAssert.equal(current.preview[0]!.suggestion?.id, another.id);
    NodeAssert.equal(current.preview[1]!.suggestion?.id, second!.id);
    NodeAssert.equal(current.preview[2]!.candidates.length, 0);
    NodeAssert.throws(() => reconcile(corrected, match), Problem);
    NodeAssert.throws(
      () => reconcile(corrected, { ...row, amount: sign * 301, postingId: first!.id }),
      Problem,
    );
    const journalOffset = corrected.postings.find(
      (p) => p.account === "Bank" && p.reversesPaymentId === paid.payments[0]!.id,
    )!;
    NodeAssert.equal(journalOffset.debit - journalOffset.credit, offset.amount);
    NodeAssert.throws(
      () => reconcile(corrected, { ...offset, postingId: journalOffset.id }),
      Problem,
    );
    const partial = reconcile(corrected, { ...remainder, postingId: second!.id });
    const reverse = { type: "reversePayment", id: paid.payments[1]!.id } as const;
    NodeAssert.throws(() => execute(partial, reverse), /Undo the bank match/);
    const reopened = execute(partial, {
      type: "unreconcileBank",
      id: partial.reconciliations[0]!.id,
    });
    const cancelled = execute(reopened, reverse);
    NodeAssert.equal(reviewStatement(cancelled, [remainder]).open.length, 2);
    NodeAssert.equal(reviewStatement(cancelled, [remainder]).preview[0]!.candidates.length, 0);
  });
}

NodeTest.test("month close protects both matched and open bank entries", (t) => {
  const { books, execute, reconcile } = setup(t);
  const match = { ...receipt, postingId: books.postings.find((p) => p.account === "Bank")!.id };
  const close = {
    type: "closeMonth",
    through: date,
    reviewed: true,
    reason: "Reviewed bank entries",
  } as const;
  const closed = execute(books, close);
  NodeAssert.throws(() => reconcile(closed, match), /locked/);
  const unlocked = execute(closed, {
    type: "setPeriodLock",
    through: "",
    reason: "Bank correction",
  });
  const matched = reconcile(unlocked, match);
  const again = execute(matched, close);
  NodeAssert.throws(
    () => execute(again, { type: "unreconcileBank", id: again.reconciliations[0]!.id }),
    /locked/,
  );
});
