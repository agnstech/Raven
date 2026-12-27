// oxlint-disable effecttsgo/node-builtin-import -- Standalone Node tests of the local SQLite service.
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command, type DocumentInput } from "../books.ts";
import { previewNote, remainingQuantities } from "../notes.ts";
import { bankEntries } from "../reconciliation.ts";
import { gstReport } from "../gst.ts";
import { restore } from "./backup.ts";
import { Ledger, Problem } from "./ledger.ts";

const date = "2025-04-01";
const returned = "2025-04-02";
const first = { index: 0, quantity: 1 };
const second = { index: 1, quantity: 1 };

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
  const save = (books: Books | null, command: Command) => ledger.execute(request(books, command));
  function company(name: string, kind: DocumentInput["kind"] = "sale", issue = true) {
    const initial = save(null, {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
      prefix: "CN",
    });
    const contact = save(initial, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Contact", role: "both" },
    });
    const line = { description: "Part", quantity: 2, rate: 125, taxBps: 1800 };
    return save(contact, {
      type: "saveInvoice",
      issue,
      invoice: {
        partyId: contact.parties[0]!.id,
        date,
        dueDate: date,
        kind,
        notes: "",
        reference: "",
        items: [line, { ...line, quantity: 1 }],
      },
    });
  }
  return { ledger, save, company };
}

function issue(invoiceId: string, lines = [first]) {
  return { type: "issueNote" as const, invoiceId, date: returned, reason: "  Damaged  ", lines };
}

function pay(invoiceId: string, amount: number): Command {
  return {
    type: "pay",
    payment: { invoiceId, amount, date: returned, method: "bank", reference: "" },
  };
}

for (const kind of ["sale", "purchase"] as const) {
  NodeTest.test(
    kind + " returns post once, reverse on the original date and preserve the document",
    (t) => {
      const { ledger, save, company } = setup(t);
      const original = company("Shop", kind);
      const invoice = original.invoices[0]!;
      const command = issue(invoice.id, [first, second]);
      const issueRequest = request(original, command);
      const books = ledger.execute(issueRequest);
      NodeAssert.deepEqual(ledger.execute(issueRequest), books);
      NodeAssert.throws(() => save(original, command), /changed/);
      NodeAssert.throws(
        () => ledger.execute({ ...issueRequest, command: issue(invoice.id) }),
        /already used/,
      );
      const note = books.notes[0]!;
      NodeAssert.equal(note.kind, kind === "sale" ? "credit" : "debit");
      NodeAssert.equal(note.reason, "Damaged");
      NodeAssert.deepEqual(books.invoices[0], { ...invoice, credited: 296 });
      NodeAssert.deepEqual(books.payments, []);
      NodeAssert.deepEqual(note.lines, [
        { ...first, subtotal: 125, tax: 23 },
        { ...second, subtotal: 125, tax: 23 },
      ]);
      const postings = books.postings.slice(original.postings.length);
      NodeAssert.ok(
        postings.every(
          (p) =>
            p.groupId === note.id &&
            p.invoiceId === invoice.id &&
            p.partyId === invoice.partyId &&
            p.date === returned,
        ),
      );
      NodeAssert.deepEqual(
        postings.map((p) => [p.account, p.debit - p.credit]),
        kind === "sale"
          ? [
              ["Receivables", -296],
              ["Sales", 250],
              ["Output tax", 46],
            ]
          : [
              ["Payables", 296],
              ["Purchases", -250],
              ["Input tax", -46],
            ],
      );
      NodeAssert.throws(() => save(books, { type: "voidInvoice", id: invoice.id }), /notes/);
      const reverse = { type: "reverseNote", id: note.id } as const;
      const undo = request(books, reverse);
      const reversed = ledger.execute(undo);
      NodeAssert.deepEqual(ledger.execute(undo), reversed);
      NodeAssert.throws(() => save(reversed, reverse), /already been reversed/);
      NodeAssert.deepEqual(reversed.notes[0], { ...note, reversed: true });
      NodeAssert.deepEqual(reversed.invoices[0], { ...invoice, credited: 0 });
      const offsets = reversed.postings.slice(books.postings.length);
      NodeAssert.notEqual(offsets[0]!.groupId, note.id);
      NodeAssert.ok(offsets.every((p) => p.groupId === offsets[0]!.groupId));
      NodeAssert.deepEqual(
        offsets.map((p) => [p.account, p.date, p.debit, p.credit]),
        postings.map((p) => [p.account, p.date, p.credit, p.debit]),
      );
      NodeAssert.deepEqual(
        reversed.audit.slice(-2).map((e) => [e.action, e.target]),
        [
          ["issueNote", note.id],
          ["reverseNote", note.id],
        ],
      );
      NodeAssert.ok(books.audit.at(-1)!.detail.includes("Damaged"));
      const voided = save(reversed, { type: "voidInvoice", id: invoice.id });
      NodeAssert.throws(() => save(voided, command), /issued/);
    },
  );
}

NodeTest.test(
  "split returns round cumulatively per line, including after reversal and reissue",
  (t) => {
    const { save, company } = setup(t);
    const original = company("Shop");
    const invoice = original.invoices[0]!;
    const partial = save(original, issue(invoice.id));
    NodeAssert.deepEqual(remainingQuantities(invoice, partial.notes), [1, 1]);
    NodeAssert.throws(
      () => save(partial, issue(invoice.id, [{ index: 0, quantity: 2 }])),
      /remaining/,
    );
    const preview = previewNote(partial.invoices[0]!, partial.notes, [first]);
    NodeAssert.deepEqual(preview.lines, [{ ...first, subtotal: 125, tax: 22 }]);
    const next = save(partial, issue(invoice.id));
    NodeAssert.equal(next.notes[1]!.total, preview.total);
    NodeAssert.throws(() => save(next, { type: "reverseNote", id: next.notes[0]!.id }), /rounding/);
    const reversed = save(next, { type: "reverseNote", id: next.notes[1]!.id });
    const full = save(reversed, issue(invoice.id, [first, second]));
    NodeAssert.deepEqual(remainingQuantities(invoice, full.notes), [0, 0]);
    NodeAssert.equal(full.invoices[0]!.credited, invoice.total);
    NodeAssert.equal(full.notes[0]!.tax + full.notes[2]!.tax, invoice.tax);
    NodeAssert.equal(new Set(full.notes.map((note) => note.number)).size, 3);
    NodeAssert.throws(() => save(full, pay(invoice.id, 1)), /outstanding/);
  },
);

NodeTest.test("partial returns cannot depend on rounding in a later accounting period", (t) => {
  const { ledger, save, company } = setup(t);
  const original = company("Shop");
  const id = original.invoices[0]!.id;
  const may = { ...issue(id), date: "2025-05-01" };
  const posted = save(original, may);
  NodeAssert.throws(() => save(posted, issue(id)), /latest active return on 2025-05-01/);
  NodeAssert.throws(() => save(posted, issue(id, [second])), /latest active return/);
  NodeAssert.deepEqual(ledger.read(null), posted);
  const reset = save(posted, { type: "reverseNote", id: posted.notes[0]!.id });
  const april = save(reset, issue(id));
  const both = save(april, may);
  const closed = save(both, {
    type: "setPeriodLock",
    through: "2025-04-30",
    reason: "Close April",
  });
  const corrected = save(closed, { type: "reverseNote", id: both.notes[2]!.id });
  NodeAssert.equal(corrected.invoices[0]!.credited, april.invoices[0]!.credited);
  NodeAssert.deepEqual(corrected.notes[1], april.notes[1]);
});

NodeTest.test("payments and returns share the unpaid balance without implicit refunds", (t) => {
  const { ledger, save, company } = setup(t);
  const original = company("Shop", "purchase");
  const id = original.invoices[0]!.id;
  const paid = save(original, pay(id, 148));
  NodeAssert.throws(() => save(paid, issue(id, [first, second])), /unpaid/);
  const partial = save(paid, issue(id));
  NodeAssert.throws(() => save(partial, issue(id, [second])), /unpaid/);
  NodeAssert.throws(() => save(partial, pay(id, 148)), /outstanding/);
  NodeAssert.deepEqual(ledger.read(null), partial);
  const settled = save(partial, pay(id, 147));
  NodeAssert.throws(() => save(settled, issue(id)), /unpaid/);
  const undone = save(settled, { type: "reversePayment", id: settled.payments[1]!.id });
  const closed = save(undone, issue(id));
  NodeAssert.equal(closed.invoices[0]!.paid, 148);
  NodeAssert.equal(closed.invoices[0]!.credited, 295);
  NodeAssert.deepEqual(closed.payments, undone.payments);
});

NodeTest.test(
  "invalid dates, quantities, reasons and foreign IDs leave the ledger unchanged",
  (t) => {
    const { ledger, save, company } = setup(t);
    NodeAssert.deepEqual(ledger.read(null).notes, []);
    const draft = company("Draft", "sale", false);
    const original = company("Shop");
    const command = issue(original.invoices[0]!.id);
    NodeAssert.throws(() => save(draft, issue(draft.invoices[0]!.id)), /issued/);
    NodeAssert.throws(() => save(draft, command), /not found/);
    for (const patch of [
      { date: "2025-03-31" },
      { date: "2025-04-31" },
      { date: "9999-01-01" },
      { reason: "  " },
      { reason: "x".repeat(501) },
      { lines: [] },
      { lines: [first, first] },
      { lines: [second, { ...first, index: 2 }] },
      { lines: [{ ...first, index: -1 }] },
      { lines: [{ ...first, index: 0.1 }] },
      ...[0, -1, 1.5, 3, Number.MAX_SAFE_INTEGER + 1].map((quantity) => ({
        lines: [{ ...first, quantity }],
      })),
    ]) {
      NodeAssert.throws(() => save(original, { ...command, ...patch }), Problem);
    }
    NodeAssert.throws(
      () =>
        ledger.execute({ ...request(original, command), command: { ...command, lines: [null] } }),
      Problem,
    );
    NodeAssert.deepEqual(ledger.read(original.company!.id), original);
    const forged = {
      ...command,
      kind: "debit",
      total: 1,
      lines: [{ ...first, subtotal: 1, tax: 0 }],
    };
    const books = save(original, forged);
    NodeAssert.equal(books.notes[0]!.total, 148);
    NodeAssert.equal(books.notes[0]!.kind, "credit");
    NodeAssert.throws(
      () => save(draft, { type: "reverseNote", id: books.notes[0]!.id }),
      /not found/,
    );
  },
);

NodeTest.test(
  "locks cover the note posting date and its reversal independently of the invoice date",
  (t) => {
    const { ledger, save, company } = setup(t);
    const original = company("Shop");
    const command = issue(original.invoices[0]!.id);
    const lock = { type: "setPeriodLock", through: date, reason: "Close books" } as const;
    const locked = save(original, lock);
    NodeAssert.throws(() => save(locked, { ...command, date }), /locked/);
    const open = save(locked, command);
    const closed = save(open, { ...lock, through: returned });
    NodeAssert.throws(
      () => save(closed, { type: "reverseNote", id: closed.notes[0]!.id }),
      /locked/,
    );
    NodeAssert.throws(() => save(closed, command), /locked/);
    NodeAssert.deepEqual(ledger.read(null), closed);
  },
);

NodeTest.test(
  "restored books retain active and reversed notes and continue company numbering",
  async (t) => {
    const { ledger, save, company } = setup(t);
    const a = company("Shop");
    const b = company("Other shop");
    const command = issue(a.invoices[0]!.id);
    const firstNote = save(a, command);
    const other = save(b, issue(b.invoices[0]!.id));
    NodeAssert.equal(firstNote.notes[0]!.number, other.notes[0]!.number);
    NodeAssert.notEqual(firstNote.notes[0]!.number, a.invoices[0]!.number);
    const reversed = save(firstNote, { type: "reverseNote", id: firstNote.notes[0]!.id });
    const active = save(reversed, command);
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-notes-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const file = NodePath.join(dir, "backup.sqlite");
    await ledger.backup(file);
    const destination = NodePath.join(dir, "restored");
    await restore(file, destination);
    const restored = new Ledger(NodePath.join(destination, "books.sqlite"));
    try {
      NodeAssert.deepEqual(restored.read(a.company!.id), active);
      const next = restored.execute(request(active, command));
      NodeAssert.equal(next.notes[2]!.number, "CN00003");
      NodeAssert.equal(next.notes[2]!.tax, 22);
    } finally {
      restored.close();
    }
  },
);

NodeTest.test(
  "two odd-paise returns unwind both local GST components without rewriting issued notes",
  (t) => {
    const { company, save } = setup(t);
    const draft = company("Shop", "sale", false);
    const original = draft.invoices[0]!;
    const sale = save(draft, {
      type: "saveInvoice",
      id: original.id,
      issue: true,
      invoice: {
        ...original,
        taxMode: "local",
        items: [{ description: "Part", rate: 1020, taxBps: 500, quantity: 2 }],
      },
    });
    const part = save(sale, issue(original.id));
    const both = save(part, issue(original.id));
    NodeAssert.deepEqual(
      both.notes.map((n) => [n.cgst, n.tax - n.cgst!]),
      [
        [25, 26],
        [26, 25],
      ],
    );
    const report = gstReport(both).sale;
    NodeAssert.deepEqual([report.cgst, report.sgst, report.ledgerTax], [0n, 0n, 0n]);
    NodeAssert.throws(() => save(both, { type: "reverseNote", id: both.notes[0]!.id }), /rounding/);
    const reversed = save(both, { type: "reverseNote", id: both.notes[1]!.id });
    const again = save(reversed, issue(original.id));
    NodeAssert.equal(again.notes[2]!.cgst, 26);
  },
);

for (const kind of ["sale", "purchase"] as const) {
  NodeTest.test(kind + " settled refund is exact, reconciliable and reversible only once", (t) => {
    const { save, company } = setup(t);
    const initial = company("Refund test", kind);
    const doc = initial.invoices[0]!;
    const paid = save(initial, pay(doc.id, doc.total));
    const refund = { amount: 148, method: "bank" as const, reference: "RF-01" };
    const command = { ...issue(doc.id), refund };
    NodeAssert.throws(
      () => save(paid, { ...command, refund: { ...refund, amount: 147 } }),
      /exact refund/,
    );
    const result = save(paid, command);
    const note = result.notes[0]!;
    NodeAssert.equal(result.invoices[0]!.paid, doc.total - 148);
    NodeAssert.equal(result.invoices[0]!.credited, 148);
    NodeAssert.throws(() => save(result, { ...issue(doc.id, [second]), refund }), /already used/);
    NodeAssert.throws(
      () => save(result, { type: "reversePayment", id: paid.payments[0]!.id }),
      /cannot be reversed/,
    );
    const bank = result.postings.find((p) => p.groupId === note.id && p.account === "Bank")!;
    const amount = kind === "sale" ? -148 : 148;
    NodeAssert.equal(bank.debit - bank.credit, amount);
    const matched = save(result, {
      type: "reconcileBank",
      matches: [
        { postingId: bank.id, date: returned, description: "Refund", reference: "RF-01", amount },
      ],
    });
    const reverse = { type: "reverseNote" as const, id: note.id };
    NodeAssert.throws(() => save(matched, reverse), /bank match/);
    const undone = save(matched, { type: "unreconcileBank", id: matched.reconciliations[0]!.id });
    const reversed = save(undone, reverse);
    NodeAssert.equal(reversed.invoices[0]!.paid, doc.total);
    NodeAssert.equal(bankEntries(reversed).has(bank.id), false);
    NodeAssert.throws(() => save(reversed, reverse), /already been reversed/);
  });
}
NodeTest.test("mixed return credits the unpaid part and refunds only the excess in cash", (t) => {
  const { save, company } = setup(t);
  const initial = company("Mixed");
  const doc = initial.invoices[0]!;
  const paid = save(initial, pay(doc.id, doc.total - 100));
  const result = save(paid, {
    ...issue(doc.id),
    refund: { method: "cash", amount: 48, reference: "Cash-01" },
  });
  const lines = result.postings.filter((p) => p.groupId === result.notes[0]!.id);
  NodeAssert.equal(lines.find((p) => p.account === "Cash")?.credit, 48);
  NodeAssert.equal(lines.find((p) => p.account === "Receivables")?.credit, 100);
  NodeAssert.equal(result.invoices[0]!.paid, doc.total - 148);
});
