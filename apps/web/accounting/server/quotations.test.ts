// oxlint-disable effecttsgo/node-builtin-import -- Standalone Node test of SQLite backup and recovery.
import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { emptyDetails, today, type Books, type Command } from "../books.ts";
import { stockBalances } from "../inventory.ts";
import { quotationStatus, type QuotationInput } from "../quotations.ts";
import { restore } from "./backup.ts";
import { Ledger, Problem } from "./ledger.ts";

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  function save(b: Books | null, command: Command, requestId: string = NodeCrypto.randomUUID()) {
    return ledger.execute({
      companyId: b?.company?.id ?? null,
      revision: b?.revision ?? 0,
      requestId,
      command,
    });
  }
  function company(name: string) {
    const b = save(null, {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
      prefix: "INV",
    });
    const customer = save(b, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Ana", role: "customer" },
    });
    return save(customer, {
      type: "saveStockItem",
      item: {
        sku: "R",
        name: "Roll",
        unit: "pc",
        rate: 12345,
        taxBps: 1800,
        openingQty: 8,
        reorderLevel: 1,
      },
    });
  }
  return { ledger, save, company };
}

function input(b: Books): QuotationInput {
  return {
    partyId: b.parties[0]!.id,
    date: today(),
    validUntil: today(),
    taxMode: "local",
    reference: "PO-2",
    notes: "Two parcels",
    terms: "Dispatch on confirmation.",
    placeOfSupply: "Goa",
    shipTo: "Warehouse",
    items: [
      {
        itemId: b.stockItems[0]!.id,
        description: "Roll",
        quantity: 2,
        rate: 12345,
        taxBps: 1800,
        unit: "pc",
        hsn: "1234",
      },
      { description: "Delivery", quantity: 1, rate: 10, taxBps: 500 },
    ],
  };
}

NodeTest.test(
  "company numbering survives edits, draft deletion and backup, independently of sales",
  async (t) => {
    const { ledger, save, company } = setup(t);
    const a = company("A");
    const b = company("B");
    const request = { type: "saveQuotation", quotation: input(a) } as const;
    const created = save(a, request, "new-quote");
    NodeAssert.deepEqual(save(a, request, "new-quote"), created);
    const { id, number } = created.quotations[0]!;
    const second = save(b, { type: "saveQuotation", quotation: input(b) });
    NodeAssert.equal(second.quotations[0]!.number, number);
    NodeAssert.throws(() => save(second, { type: "deleteQuotation", id }), /not found/);
    const edited = save(created, { ...request, id, quotation: { ...input(a), notes: "Edited" } });
    NodeAssert.equal(edited.quotations[0]!.number, number);
    NodeAssert.equal(edited.quotations[0]!.notes, "Edited");
    const deleted = save(edited, { type: "deleteQuotation", id });
    const replacement = save(deleted, request);
    NodeAssert.equal(replacement.quotations[0]!.number, "QT-00002");
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-quotes-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const file = NodePath.join(dir, "backup.sqlite");
    await ledger.backup(file);
    const target = NodePath.join(dir, "restore");
    await restore(file, target);
    const restored = new Ledger(NodePath.join(target, "books.sqlite"));
    try {
      NodeAssert.deepEqual(restored.read(a.company!.id), replacement);
    } finally {
      restored.close();
    }
  },
);

NodeTest.test(
  "invalid dates, lines, contacts, tax and foreign IDs cannot consume numbers or revisions",
  (t) => {
    const { ledger, save, company } = setup(t);
    const a = company("A");
    const b = company("B");
    const withSupplier = save(a, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Vendor", role: "supplier" },
    });
    const q = input(a);
    const line = q.items[0]!;
    for (const patch of [
      { date: "2026-02-30" },
      { validUntil: "2000-01-01" },
      { paymentDays: -1 },
      { paymentDays: 1.25 },
      { paymentDays: 3651 },
      { taxMode: "none" as const },
      { partyId: b.parties[0]!.id },
      { partyId: withSupplier.parties[1]!.id },
      { items: [] },
      { items: Array(501).fill(line) },
      ...[
        { quantity: 1.2 },
        { rate: 0 },
        { rate: Number.MAX_SAFE_INTEGER },
        { taxBps: -1 },
        { itemId: b.stockItems[0]!.id },
        { unit: "kg" },
        { description: " " },
      ].map((change) => ({ items: [{ ...line, ...change }] })),
    ]) {
      NodeAssert.throws(
        () => save(withSupplier, { type: "saveQuotation", quotation: { ...q, ...patch } }),
        Problem,
      );
    }
    NodeAssert.deepEqual(ledger.read(a.company!.id), withSupplier);
    const forged = { ...q, total: 1, number: "OVERRIDE", status: "accepted", invoiceId: "other" };
    const created = save(withSupplier, { type: "saveQuotation", quotation: forged });
    NodeAssert.equal(created.quotations[0]!.number, "QT-00001");
    NodeAssert.equal(created.quotations[0]!.status, "draft");
    NodeAssert.equal(created.quotations[0]!.total, 29145);
    NodeAssert.equal(created.quotations[0]!.invoiceId, undefined);
    const item = a.stockItems[0]!;
    NodeAssert.throws(
      () => save(created, { type: "saveStockItem", id: item.id, item: { ...item, unit: "kg" } }),
      /unit/,
    );
  },
);

NodeTest.test(
  "only sent quotations receive a decision and expiry blocks sending, acceptance and conversion",
  (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 6, 10, 12) });
    const { save, company } = setup(t);
    const original = company("A");
    const request = { type: "saveQuotation", quotation: input(original) } as const;
    const draft = save(original, request);
    const id = draft.quotations[0]!.id;
    const sent = { type: "setQuotationStatus", status: "sent", id } as const;
    const accept = { ...sent, status: "accepted" } as const;
    const convert = { type: "convertQuotation", id } as const;
    NodeAssert.throws(() => save(draft, accept), /status/);
    const shared = save(draft, sent);
    NodeAssert.throws(() => save(shared, { ...request, id }), /draft/);
    NodeAssert.throws(() => save(shared, { type: "deleteQuotation", id }), /draft/);
    NodeAssert.throws(() => save(shared, convert), /accepted/);
    const declined = save(shared, { ...sent, status: "declined" });
    NodeAssert.throws(() => save(declined, accept), /status/);
    NodeAssert.throws(() => save(declined, convert), /accepted/);
    let books = declined;
    for (const status of ["draft", "sent", "accepted"]) {
      books = save(books, request);
      const key = books.quotations.at(-1)!.id;
      if (status !== "draft") books = save(books, { ...sent, id: key });
      if (status === "accepted") books = save(books, { ...accept, id: key });
    }
    t.mock.timers.tick(86400000);
    NodeAssert.equal(quotationStatus(books.quotations[0]!), "declined");
    for (const [index, command] of [sent, accept, convert].entries()) {
      const q = books.quotations[index + 1]!;
      NodeAssert.equal(quotationStatus(q), "expired");
      NodeAssert.throws(() => save(books, { ...command, id: q.id }), /expired/);
    }
  },
);

NodeTest.test(
  "conversion is atomic and retry-safe, deletion restores acceptance, only issue posts and moves stock",
  (t) => {
    const { ledger, save, company } = setup(t);
    const b = company("A");
    const draft = save(b, { type: "saveQuotation", quotation: { ...input(b), paymentDays: 30 } });
    const q = draft.quotations[0]!;
    NodeAssert.equal(q.tax, 4445);
    NodeAssert.equal(q.total, 29145);
    const id = q.id;
    const sent = save(draft, { type: "setQuotationStatus", id, status: "sent" });
    const accepted = save(sent, { type: "setQuotationStatus", id, status: "accepted" });
    const contact = b.parties[0]!;
    const changed = save(accepted, {
      type: "saveParty",
      id: contact.id,
      party: { ...contact, role: "supplier" },
    });
    const command = { type: "convertQuotation", id } as const;
    NodeAssert.throws(() => save(changed, command), /contact/);
    NodeAssert.deepEqual(ledger.read(b.company!.id), changed);
    const ready = save(changed, {
      type: "saveParty",
      id: contact.id,
      party: { ...contact, name: "New name" },
    });
    const converted = save(ready, command, "convert");
    NodeAssert.deepEqual(save(ready, command, "convert"), converted);
    NodeAssert.throws(() => save(ready, command), /changed/);
    NodeAssert.throws(() => save(converted, command), /unconverted/);
    NodeAssert.equal(converted.audit.at(-1)!.target, id);
    NodeAssert.equal(converted.audit.at(-1)!.action, "convertQuotation");
    NodeAssert.equal(converted.quotations[0]!.party.name, "Ana");
    const invoice = converted.invoices[0]!;
    NodeAssert.equal(converted.quotations[0]!.invoiceId, invoice.id);
    NodeAssert.equal(invoice.quotationId, id);
    NodeAssert.equal(invoice.quotationTerms, q.terms);
    NodeAssert.equal(Date.parse(invoice.dueDate) - Date.parse(invoice.date), 30 * 86400000);
    NodeAssert.throws(
      () =>
        save(converted, {
          type: "saveInvoice",
          id: invoice.id,
          issue: true,
          invoice: { ...invoice, dueDate: invoice.date },
        }),
      /payment period/,
    );
    NodeAssert.equal(invoice.status, "draft");
    NodeAssert.equal(invoice.kind, "sale");
    NodeAssert.equal(invoice.reference, q.reference);
    NodeAssert.deepEqual(invoice.items, q.items);
    NodeAssert.equal(invoice.total, q.total);
    NodeAssert.equal(invoice.number, "");
    NodeAssert.equal(converted.postings.length, 0);
    NodeAssert.equal(stockBalances(converted).get(b.stockItems[0]!.id)!.onHand, 8n);
    NodeAssert.throws(
      () =>
        save(converted, {
          type: "saveInvoice",
          id: invoice.id,
          issue: true,
          invoice: { ...invoice, partyId: "different-customer" },
        }),
      /linked quotation/,
    );
    const removed = save(converted, { type: "deleteDraft", id: invoice.id });
    NodeAssert.equal(removed.quotations[0]!.status, "accepted");
    NodeAssert.equal(removed.quotations[0]!.invoiceId, undefined);
    NodeAssert.equal(removed.invoices.length, 0);
    const again = save(removed, command);
    const sale = again.invoices[0]!;
    const edited = save(again, {
      type: "saveInvoice",
      id: sale.id,
      issue: false,
      invoice: { ...sale, notes: "Edited" },
    });
    NodeAssert.equal(edited.invoices[0]!.quotationId, id);
    const issued = save(edited, { type: "saveInvoice", id: sale.id, issue: true, invoice: sale });
    NodeAssert.equal(issued.invoices[0]!.quotationId, id);
    NodeAssert.equal(issued.invoices[0]!.quotationTerms, q.terms);
    NodeAssert.equal(issued.invoices[0]!.number, "INV-00001");
    NodeAssert.deepEqual(
      issued.postings.map((p) => [p.account, p.debit - p.credit]),
      [
        ["Receivables", 29145],
        ["Sales", -24700],
        ["Output tax", -4445],
      ],
    );
    NodeAssert.equal(stockBalances(issued).get(b.stockItems[0]!.id)!.onHand, 6n);
    NodeAssert.throws(() => save(issued, command), /unconverted/);
    NodeAssert.throws(() => save(issued, { type: "deleteDraft", id: sale.id }), /draft/);
    const voided = save(issued, { type: "voidInvoice", id: sale.id });
    NodeAssert.throws(() => save(voided, command), /unconverted/);
    NodeAssert.equal(stockBalances(voided).get(b.stockItems[0]!.id)!.onHand, 8n);
  },
);
