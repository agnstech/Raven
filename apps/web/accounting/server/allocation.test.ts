import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { allocationPlan, validateAllocation, type AllocationCommand } from "../allocation.ts";
import { emptyDetails, type Books, type Command, type DocumentInput } from "../books.ts";
import { reviewStatement } from "../reconciliation.ts";
import { Ledger, Problem } from "./ledger.ts";

const date = "2025-04-12";

function request(books: Books | null, command: Command) {
  return {
    companyId: books?.company?.id ?? null,
    revision: books?.revision ?? 0,
    requestId: NodeCrypto.randomUUID(),
    command,
  };
}

function setup(t: NodeTest.TestContext, kind: DocumentInput["kind"] = "sale") {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const save = (books: Books | null, command: Command) => ledger.execute(request(books, command));
  const contact = (books: Books, name: string) =>
    save(books, {
      type: "saveParty",
      party: { ...emptyDetails, name, role: "both" },
    });
  const company = (name: string) =>
    contact(
      save(null, {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
        prefix: "INV",
      }),
      "Trader",
    );
  const start = company("Shop");
  const partyId = start.parties[0]!.id;
  const input: DocumentInput = {
    partyId,
    kind,
    date: "2025-04-01",
    dueDate: "2025-05-01",
    notes: "",
    reference: "",
    items: [{ description: "Material", quantity: 2, rate: 10000, taxBps: 0 }],
  };
  const add = (books: Books, fields: Partial<DocumentInput> = {}, issue = true) =>
    save(books, { type: "saveInvoice", invoice: { ...input, ...fields }, issue });
  const books = add(add(start), { date: "2025-04-02", dueDate: "2025-04-10" });
  const first = { invoiceId: books.invoices[0]!.id, amount: 1501 };
  const second = { invoiceId: books.invoices[1]!.id, amount: 8000 };
  const command: AllocationCommand = {
    type: "allocatePayment",
    partyId,
    kind,
    date,
    method: kind === "sale" ? "bank" : "cash",
    reference: "  TR-42  ",
    amount: 9501,
    allocations: [first, second],
  };
  return { ledger, save, company, contact, add, books, command, first, second };
}

for (const kind of ["sale", "purchase"] as const) {
  NodeTest.test(
    kind + " allocation settles oldest dues net of returns and payments, then reverses one part",
    (t) => {
      const { ledger, save, books, command, first, second } = setup(t, kind);
      const returned = save(books, {
        type: "issueNote",
        invoiceId: second.invoiceId,
        date,
        reason: "Return",
        lines: [{ index: 0, quantity: 1 }],
      });
      const before = save(returned, {
        type: "pay",
        payment: {
          invoiceId: second.invoiceId,
          amount: 2000,
          date,
          method: "cash",
          reference: "",
        },
      });
      const plan = allocationPlan(before, command);
      NodeAssert.deepEqual(
        plan.map(({ invoice, amount }) => ({ invoiceId: invoice.id, amount })),
        [second, first],
      );
      NodeAssert.deepEqual(
        allocationPlan(before, { ...command, date: "2025-04-01" }).map((r) => r.amount),
        [0, 9501],
      );
      const input = request(before, command);
      const after = ledger.execute(input);
      NodeAssert.deepEqual(ledger.execute(input), after);
      NodeAssert.throws(() => save(before, command), /changed/);
      NodeAssert.equal(after.revision, before.revision + 1);
      NodeAssert.deepEqual(
        after.invoices.map((d) => d.paid),
        [1501, 10000],
      );
      const parts = after.payments.slice(before.payments.length);
      NodeAssert.equal(parts.length, 2);
      NodeAssert.ok(parts[0]!.batchId);
      NodeAssert.equal(parts[0]!.batchId, after.audit.at(-1)!.target);
      NodeAssert.notEqual(parts[0]!.id, parts[1]!.id);
      for (const part of parts) {
        NodeAssert.equal(part.batchId, parts[0]!.batchId);
        NodeAssert.equal(part.reference, "TR-42");
        NodeAssert.equal(part.partyId, command.partyId);
        NodeAssert.equal(
          part.amount,
          part.invoiceId === first.invoiceId ? first.amount : second.amount,
        );
        const lines = after.postings.filter((line) => line.groupId === part.id);
        NodeAssert.deepEqual(
          lines.map((line) => [line.account, line.debit - line.credit]),
          kind === "sale"
            ? [
                ["Bank", part.amount],
                ["Receivables", -part.amount],
              ]
            : [
                ["Cash", -part.amount],
                ["Payables", part.amount],
              ],
        );
      }
      const reversed = save(after, { type: "reversePayment", id: parts[0]!.id });
      NodeAssert.deepEqual(
        reversed.invoices.map((d) => d.paid),
        [0, 10000],
      );
      NodeAssert.deepEqual(reversed.payments.at(-1), parts[1]);
      NodeAssert.throws(() => save(reversed, command), /outstanding/);
      NodeAssert.deepEqual(ledger.read(after.company!.id), reversed);
    },
  );
}

NodeTest.test("bank corrections cancel only the linked payment, including single receipts", (t) => {
  const { save, books, first } = setup(t);
  const pay = {
    type: "pay",
    payment: { ...first, date, method: "bank", reference: "UTR" },
  } satisfies Command;
  const paid = save(save(books, pay), pay);
  const [original, other] = paid.postings.filter((line) => line.account === "Bank");
  const row = { amount: first.amount, date, reference: "UTR", description: "Deposit" };
  const matched = save(paid, {
    type: "reconcileBank",
    matches: [{ ...row, postingId: original!.id }],
  });
  const undo = { type: "reversePayment", id: paid.payments[0]!.id } as const;
  NodeAssert.throws(() => save(matched, undo), /Undo the bank match/);
  const unmatched = save(matched, { type: "unreconcileBank", id: matched.reconciliations[0]!.id });
  const corrected = save(unmatched, undo);
  NodeAssert.deepEqual(reviewStatement(corrected, [row]).open, [other]);
  // Older journals have no explicit pair. Guessing from date and amount
  // would also hide the unrelated receipt for this invoice.
  const legacy = corrected.postings.map(({ reversesPaymentId: _link, ...line }) => line);
  NodeAssert.equal(reviewStatement({ ...corrected, postings: legacy }, [row]).open.length, 3);
});

NodeTest.test(
  "an invalid split leaves every payment, balance, posting and audit record untouched",
  (t) => {
    const { ledger, save, books, command, first, second, add, company, contact } = setup(t);
    const other = company("Other company");
    const foreign = add(other, { partyId: other.parties[0]!.id });
    const contacts = contact(books, "Other contact");
    const mixed = add(add(contacts, { partyId: contacts.parties[1]!.id }), { kind: "purchase" });
    const draft = add(mixed, {}, false);
    const issued = add(draft);
    const current = save(issued, { type: "voidInvoice", id: issued.invoices.at(-1)!.id });
    NodeAssert.equal(allocationPlan(current, command).length, 2);
    for (const invoice of [...current.invoices.slice(2), ...foreign.invoices]) {
      NodeAssert.throws(
        () =>
          save(current, { ...command, allocations: [first, { ...second, invoiceId: invoice.id }] }),
        Problem,
      );
    }
    for (const change of [
      { date: "2025-04-01" },
      { date: "2025-02-29" },
      { date: "9999-12-31" },
      { allocations: [] },
      { allocations: [first, null] },
      { allocations: [first, { ...second, invoiceId: first.invoiceId }] },
      { amount: 9500 },
      { amount: 9502 },
      { amount: Number.MAX_SAFE_INTEGER + 1 },
      { method: "card" },
      { kind: "credit" },
      { reference: "a".repeat(201) },
      { partyId: contacts.parties[1]!.id },
      ...[0, -1, 0.5, 20001].map((amount) => ({
        amount: first.amount + amount,
        allocations: [first, { ...second, amount }],
      })),
    ]) {
      NodeAssert.throws(
        () => ledger.execute({ ...request(current, command), command: { ...command, ...change } }),
        Problem,
      );
    }
    NodeAssert.deepEqual(ledger.read(current.company!.id), current);
    const locked = save(current, { type: "setPeriodLock", through: date, reason: "Period closed" });
    NodeAssert.throws(() => save(locked, command), /locked/);
    NodeAssert.equal(save(locked, { ...command, date: "2025-04-13" }).payments.length, 2);
  },
);

NodeTest.test(
  "the same validator rejects mixed company snapshots and unsafe aggregate paise",
  (t) => {
    const { books, command, first, second } = setup(t);
    const [a, b] = books.invoices;
    const foreign = { ...b!, company: { ...b!.company, id: "other" } };
    NodeAssert.throws(
      () => validateAllocation({ ...books, invoices: [a!, foreign] }, command, date),
      /company/,
    );
    const amount = Number.MAX_SAFE_INTEGER;
    const unsafe = { ...a!, total: amount + 1, paid: amount };
    NodeAssert.throws(
      () =>
        validateAllocation(
          { ...books, invoices: [unsafe] },
          { ...command, amount: 1, allocations: [{ ...first, amount: 1 }] },
          date,
        ),
      /outstanding/,
    );
    NodeAssert.throws(
      () =>
        validateAllocation(
          { ...books, invoices: [{ ...a!, total: amount }, b!] },
          { ...command, amount, allocations: [{ ...first, amount }, second] },
          date,
        ),
      /too large/,
    );
  },
);
