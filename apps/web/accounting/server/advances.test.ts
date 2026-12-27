import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { appliedAdvance, availableAdvance, type Advance } from "../advances.ts";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { mergeChanges } from "../changes.ts";
import { outstanding, trialBalance, trialTotals } from "../financialStatements.ts";
import { reviewStatement } from "../reconciliation.ts";
import { Ledger, Problem } from "./ledger.ts";

const date = "2025-04-01";
const billed = "2025-04-02";
const applied = "2025-04-03";
const refunded = "2025-04-04";
const reason = "Duplicate entry";

function wire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function request(books: Books | null, command: Command) {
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
  function save(books: Books, command: Command) {
    const result = ledger.execute(request(books, command), "changes-v1");
    NodeAssert.ok("kind" in result && result.kind === "changes-v1", command.type);
    const merged = mergeChanges(wire(books), wire(result));
    const full = wire(ledger.read(books.company!.id));
    NodeAssert.deepEqual(merged, full);
    NodeAssert.deepEqual(JSON.parse([...ledger.readJson(books.company!.id)].join("")), full);
    return merged;
  }
  function reject(books: Books, command: Command, error: RegExp | typeof Problem = Problem) {
    NodeAssert.throws(() => ledger.execute(request(books, command)), error, command.type);
    NodeAssert.deepEqual(wire(ledger.read(books.company!.id)), books);
  }
  function company(name: string, kind: Advance["kind"] = "sale") {
    const initial = ledger.execute(
      request(null, {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
        prefix: "INV",
      }),
    );
    const contact = save(initial, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Trader", role: "both" },
    });
    const partyId = contact.parties[0]!.id;
    const invoice = {
      partyId,
      kind,
      date: billed,
      dueDate: billed,
      notes: "",
      reference: "",
      items: [{ description: "Material", quantity: 2, rate: 5000, taxBps: 0 }],
    };
    const books = save(contact, { type: "saveInvoice", invoice, issue: true });
    const record = {
      type: "recordAdvance",
      kind,
      partyId,
      date,
      method: kind === "sale" ? "bank" : "cash",
      amount: 8000,
      reference: "ADV-1",
    } satisfies Command;
    return { books, invoice, record };
  }
  return { ledger, save, reject, company };
}

function movements(books: Books) {
  const id = books.advances![0]!.id;
  const invoiceId = books.invoices[0]!.id;
  return {
    apply: { type: "applyAdvance", id, invoiceId, date: applied, amount: 3500, reference: "A1" },
    refund: {
      type: "refundAdvance",
      id,
      method: "bank",
      date: refunded,
      amount: 1200,
      reference: "R1",
    },
    reverse: { type: "reverseAdvance", id, reason },
  } as const;
}

for (const kind of ["sale", "purchase"] as const) {
  NodeTest.test(
    kind + " advances settle dues and reverse on the original dates without payments",
    (t) => {
      const { company, save, reject } = setup(t);
      const { books, record } = company("Shop", kind);
      const funded = save(books, record);
      const { apply, refund, reverse } = movements(funded);
      const sale = kind === "sale";
      const sign = sale ? 1n : -1n;
      function checkBalances(state: Books, available: number, paid: number, returned: number) {
        const advance = state.advances![0]!;
        NodeAssert.equal(availableAdvance(advance), available);
        NodeAssert.equal(appliedAdvance(state, apply.invoiceId), paid);
        NodeAssert.equal(state.invoices[0]!.paid, paid);
        NodeAssert.equal(outstanding(state.invoices[0]!), 10000 - paid);
        NodeAssert.deepEqual(state.payments, []);
        const trial = trialBalance(state.postings, { from: "", to: "" });
        const closing = (account: string) => trial.get(account)?.closing ?? 0n;
        const amount = BigInt(available + paid + returned);
        NodeAssert.equal(
          closing(sale ? "Other liabilities" : "Other assets"),
          -sign * BigInt(available),
        );
        NodeAssert.equal(closing(sale ? "Receivables" : "Payables"), sign * BigInt(10000 - paid));
        NodeAssert.equal(closing(sale ? "Bank" : "Cash"), sign * amount);
        NodeAssert.equal(closing(sale ? "Cash" : "Bank"), -sign * BigInt(returned));
        const { movement } = trialTotals(trial);
        NodeAssert.equal(movement.debit, movement.credit);
      }
      checkBalances(funded, 8000, 0, 0);
      const used = save(funded, apply);
      checkBalances(used, 4500, 3500, 0);
      reject(used, reverse);
      reject(used, { type: "voidInvoice", id: apply.invoiceId });
      const partial = save(used, { ...refund, method: sale ? "cash" : "bank" });
      checkBalances(partial, 3300, 3500, 1200);
      const [allocation, returned] = partial.advances![0]!.events;
      NodeAssert.equal(allocation!.type, "apply");
      NodeAssert.equal(returned!.type, "refund");

      function correct(state: Books, originalDate: string, eventId?: string) {
        const command = eventId ? { ...reverse, eventId } : reverse;
        reject(state, { ...command, reason: " " });
        const corrected = save(state, command);
        const group = eventId ?? reverse.id;
        const original = state.postings.filter((line) => line.groupId === group);
        const offsets = corrected.postings.slice(state.postings.length);
        NodeAssert.equal(original.length, 2);
        NodeAssert.equal(offsets.length, 2);
        NodeAssert.notEqual(offsets[0]!.groupId, group);
        NodeAssert.equal(offsets[0]!.groupId, offsets[1]!.groupId);
        for (const line of original) {
          NodeAssert.equal(line.date, originalDate);
          NodeAssert.equal(line.advanceId, reverse.id);
          NodeAssert.equal(line.advanceEventId, eventId);
          NodeAssert.equal(line.partyId, record.partyId);
          NodeAssert.equal(line.invoiceId, eventId === allocation!.id ? apply.invoiceId : "");
          const offset = offsets.find((p) => p.account === line.account)!;
          NodeAssert.equal(offset.date, originalDate);
          NodeAssert.equal(offset.reversesAdvanceId, group);
          NodeAssert.equal(offset.debit, line.credit);
          NodeAssert.equal(offset.credit, line.debit);
        }
        NodeAssert.ok(corrected.audit.at(-1)!.detail.includes(reason));
        reject(corrected, command);
        return corrected;
      }
      const unapplied = correct(partial, applied, allocation!.id);
      checkBalances(unapplied, 6800, 0, 1200);
      reject(unapplied, reverse);
      const restored = correct(unapplied, refunded, returned!.id);
      checkBalances(restored, 8000, 0, 0);
      const cancelled = correct(restored, date);
      NodeAssert.equal(cancelled.advances![0]!.reversed, true);
      NodeAssert.ok(cancelled.advances![0]!.events.every((event) => event.reversed));
      checkBalances(cancelled, 0, 0, 0);
      reject(cancelled, apply);
      reject(cancelled, refund);
    },
  );
}

NodeTest.test(
  "applications respect payments, returns and the remaining refundable advance",
  (t) => {
    const { company, save, reject } = setup(t);
    const { books, record } = company("Shop");
    const funded = save(books, record);
    const { apply, refund, reverse } = movements(funded);
    const { invoiceId } = apply;
    const credit = save(funded, {
      type: "issueNote",
      invoiceId,
      date: billed,
      reason: "Return",
      lines: [{ index: 0, quantity: 1 }],
    });
    const payment = {
      invoiceId,
      date: billed,
      method: "cash",
      amount: 1500,
      reference: "",
    } as const;
    const paid = save(credit, { type: "pay", payment });
    reject(paid, { ...apply, amount: 3501 });
    const settled = save(paid, apply);
    NodeAssert.equal(outstanding(settled.invoices[0]!), 0);
    NodeAssert.deepEqual(settled.payments, paid.payments);
    reject(settled, { type: "pay", payment: { ...payment, amount: 1 } });
    reject(settled, { ...refund, amount: 4501 });
    const exhausted = save(settled, { ...refund, amount: 4500 });
    const advance = exhausted.advances![0]!;
    NodeAssert.equal(availableAdvance(advance), 0);
    reject(exhausted, { ...refund, amount: 1 });
    const reopened = save(exhausted, { ...reverse, eventId: advance.events[0]!.id });
    NodeAssert.deepEqual(reopened.invoices, paid.invoices);
    NodeAssert.deepEqual(reopened.payments, paid.payments);
    NodeAssert.equal(availableAdvance(reopened.advances![0]!), 3500);
  },
);

NodeTest.test("only the right contact, direction and issued document can use an advance", (t) => {
  const { company, save, reject } = setup(t);
  const { books, record, invoice } = company("Shop");
  let state = books;
  for (const role of ["supplier", "customer"] as const) {
    state = save(state, { type: "saveParty", party: { ...emptyDetails, name: role, role } });
    const partyId = state.parties.at(-1)!.id;
    const kind = role === "supplier" ? "sale" : "purchase";
    reject(state, { ...record, partyId, kind }, /role/);
  }
  const other = { ...invoice, partyId: state.parties.at(-1)!.id };
  state = save(state, { type: "saveInvoice", invoice: other, issue: true });
  state = save(state, {
    type: "saveInvoice",
    invoice: { ...invoice, kind: "purchase" },
    issue: true,
  });
  state = save(state, { type: "saveInvoice", invoice, issue: false });
  state = save(state, { type: "saveInvoice", invoice, issue: true });
  state = save(state, { type: "voidInvoice", id: state.invoices.at(-1)!.id });
  const funded = save(state, record);
  const { apply, refund } = movements(funded);
  for (const doc of funded.invoices.slice(1)) reject(funded, { ...apply, invoiceId: doc.id });
  for (const amount of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    reject(funded, { ...record, amount });
    reject(funded, { ...apply, amount });
    reject(funded, { ...refund, amount });
  }
  reject(funded, { ...record, date: "2025-02-29" });
  reject(funded, { ...apply, date });
  reject(funded, { ...refund, date: "2025-03-31" });
  const partial = save(funded, { ...refund, date: billed });
  reject(partial, { ...apply, amount: 6801 });
  const exhausted = save(partial, { ...apply, amount: 6800 });
  NodeAssert.equal(availableAdvance(exhausted.advances![0]!), 0);
  reject(exhausted, { ...apply, amount: 1 });
});

NodeTest.test(
  "foreign contacts, invoices, advances and movement IDs cannot change either company",
  (t) => {
    const { ledger, company, save, reject } = setup(t);
    const a = company("First");
    const b = company("Second");
    const first = save(a.books, a.record);
    const second = save(b.books, b.record);
    const { apply, refund, reverse } = movements(first);
    const foreign = movements(second);
    reject(first, b.record, /not found/);
    reject(first, { ...apply, invoiceId: foreign.apply.invoiceId }, /not found/);
    reject(first, { ...apply, id: foreign.apply.id }, /not found/);
    reject(first, foreign.refund, /not found/);
    reject(first, foreign.reverse, /not found/);
    const local = save(first, refund);
    const other = save(second, foreign.refund);
    reject(local, { ...reverse, eventId: other.advances![0]!.events[0]!.id });
    NodeAssert.deepEqual(wire(ledger.read(other.company!.id)), other);
  },
);

NodeTest.test("period locks follow each movement and its correction independently", (t) => {
  const { company, save, reject } = setup(t);
  const { books, record } = company("Shop");
  const funded = save(books, record);
  const { apply, refund, reverse } = movements(funded);
  const lock = { type: "setPeriodLock", through: applied, reason: "Closed" } as const;
  const used = save(funded, apply);
  const closed = save(used, lock);
  reject(closed, record, /locked/);
  reject(closed, apply, /locked/);
  reject(closed, { ...refund, date: applied }, /locked/);
  reject(closed, { ...reverse, eventId: used.advances![0]!.events[0]!.id }, /locked/);
  const later = save(closed, refund);
  const undo = { ...reverse, eventId: later.advances![0]!.events[1]!.id };
  const locked = save(later, { ...lock, through: refunded });
  reject(locked, undo, /locked/);
  const partlyOpen = save(locked, { ...lock, through: date, reason: "Reopen movements" });
  const restored = save(save(partlyOpen, undo), {
    ...reverse,
    eventId: used.advances![0]!.events[0]!.id,
  });
  reject(restored, reverse, /locked/);
});

NodeTest.test(
  "bank matches protect both funding and refunds until unmatched and corrected",
  (t) => {
    const { company, save, reject } = setup(t);
    const { books, record } = company("Shop");
    const funded = save(books, record);
    const { refund, reverse } = movements(funded);
    const partial = save(funded, refund);
    const receipt = { date, amount: 8000, description: "Deposit", reference: record.reference };
    const outgoing = {
      date: refunded,
      amount: -1200,
      description: "Refund",
      reference: refund.reference,
    };
    const rows = [receipt, outgoing];
    const review = reviewStatement(partial, rows);
    const matches = rows.map((row, i) => ({
      ...row,
      postingId: review.preview[i]!.suggestion!.id,
    }));
    const matched = save(partial, { type: "reconcileBank", matches });
    const undo = { ...reverse, eventId: partial.advances![0]!.events[0]!.id };
    reject(matched, undo, /bank match/i);
    const released = save(matched, { type: "unreconcileBank", id: matched.reconciliations[1]!.id });
    const restored = save(released, undo);
    reject(restored, reverse, /bank match/i);
    const open = save(restored, { type: "unreconcileBank", id: matched.reconciliations[0]!.id });
    NodeAssert.deepEqual(reviewStatement(open, rows).open, reviewStatement(funded, rows).open);
    const corrected = save(open, reverse);
    NodeAssert.equal(reviewStatement(corrected, rows).byId.size, 0);
    for (const match of matches) reject(corrected, { type: "reconcileBank", matches: [match] });
  },
);
