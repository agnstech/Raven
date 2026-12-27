// oxlint-disable effecttsgo/node-builtin-import -- Standalone local SQLite tests run with node --test.
import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { emptyDetails, today, type Books, type Command } from "../books.ts";
import { stockBalances } from "../inventory.ts";
import type { PurchaseOrderInput } from "../purchaseOrders.ts";
import { Ledger, Problem } from "./ledger.ts";
import { restore } from "./backup.ts";

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  function save(
    books: Books | null,
    command: Command,
    requestId: string = NodeCrypto.randomUUID(),
  ) {
    return ledger.execute({
      companyId: books?.company?.id ?? null,
      revision: books?.revision ?? 0,
      requestId,
      command,
    });
  }
  function company(name: string) {
    const start = save(null, {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
      prefix: "IN",
    });
    const supplier = save(start, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Weavers", role: "supplier" },
    });
    return save(supplier, {
      type: "saveStockItem",
      item: {
        sku: "R",
        name: "Ribbon",
        unit: "roll",
        rate: 12345,
        taxBps: 1800,
        openingQty: 4,
        reorderLevel: 1,
      },
    });
  }
  const books = company("Shop");
  const order: PurchaseOrderInput = {
    partyId: books.parties[0]!.id,
    date: today(),
    expectedDate: today(),
    reference: "Supplier quote 11",
    notes: "Gate 2",
    terms: "Deliver before noon.",
    taxMode: "interstate",
    placeOfSupply: "Goa",
    shipTo: "Warehouse",
    items: [
      {
        itemId: books.stockItems[0]!.id,
        description: "Ribbon",
        quantity: 2,
        rate: 12345,
        taxBps: 1800,
        unit: "roll",
        hsn: "1234",
      },
      { description: "Delivery", quantity: 1, rate: 10, taxBps: 500 },
    ],
  };
  return { books, order, ledger, save, company };
}

NodeTest.test("purchase order validation and numbering are scoped to the company", (t) => {
  const { books, order, ledger, save, company } = setup(t);
  const other = company("Other");
  const b = save(books, {
    type: "saveParty",
    party: { ...emptyDetails, name: "Customer", role: "customer" },
  });
  const line = order.items[0]!;
  for (const patch of [
    { date: "2026-02-30" },
    { expectedDate: "2026-02-30" },
    { expectedDate: "2000-01-01" },
    { terms: "x".repeat(4001) },
    { partyId: other.parties[0]!.id },
    { partyId: b.parties[1]!.id },
    { taxMode: "none" as const },
    { items: [] },
    { items: Array(501).fill(line) },
    ...[
      { quantity: 1.25 },
      { quantity: 0 },
      { rate: 0 },
      { rate: Number.MAX_SAFE_INTEGER },
      { taxBps: -1 },
      { unit: "kg" },
      { description: " " },
      { itemId: other.stockItems[0]!.id },
    ].map((change) => ({ items: [{ ...line, ...change }] })),
  ]) {
    NodeAssert.throws(() => save(b, { type: "saveOrder", order: { ...order, ...patch } }), Problem);
  }
  NodeAssert.deepEqual(ledger.read(b.company!.id), b);
  const forged = { ...order, number: "fake", total: 1, status: "confirmed", invoiceId: "other" };
  const draft = save(b, { type: "saveOrder", order: forged });
  const first = draft.orders[0]!;
  NodeAssert.equal(first.number, "PO-00001");
  NodeAssert.equal(first.status, "draft");
  NodeAssert.equal(first.invoiceId, undefined);
  NodeAssert.equal(first.tax, 4445);
  NodeAssert.equal(first.total, 29145);
  NodeAssert.throws(() => save(other, { type: "confirmOrder", id: first.id }), /not found/);
  const stock = b.stockItems[0]!;
  NodeAssert.throws(
    () => save(draft, { type: "saveStockItem", id: stock.id, item: { ...stock, unit: "kg" } }),
    /unit/,
  );
  const edited = save(draft, {
    type: "saveOrder",
    id: first.id,
    order: { ...order, expectedDate: "", notes: "Revised" },
  });
  NodeAssert.equal(edited.orders.length, 1);
  NodeAssert.deepEqual(edited.orders[0], { ...first, expectedDate: "", notes: "Revised" });
});

NodeTest.test("backup restores both links and keeps the order sequence", async (t) => {
  const { ledger, books, order, save } = setup(t);
  const created = save(books, { type: "saveOrder", order });
  const { id } = created.orders[0]!;
  const confirmed = save(created, { type: "confirmOrder", id });
  const converted = save(confirmed, { type: "convertOrder", id });
  const dir = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "raven-orders-"));
  t.after(() => dir.remove());
  const backup = NodePath.join(dir.path, "backup.sqlite");
  const target = NodePath.join(dir.path, "restore");
  await ledger.backup(backup);
  await restore(backup, target);
  const restored = new Ledger(NodePath.join(target, "books.sqlite"));
  try {
    const companyId = books.company!.id;
    NodeAssert.deepEqual(restored.read(companyId), converted);
    const next = restored.execute({
      companyId,
      revision: converted.revision,
      requestId: NodeCrypto.randomUUID(),
      command: { type: "saveOrder", order },
    });
    NodeAssert.equal(next.orders[1]!.number, "PO-00002");
  } finally {
    restored.close();
  }
});

NodeTest.test("only a current draft can be confirmed and cancellation is final", (t) => {
  const { books, order, save } = setup(t);
  const future = save(books, {
    type: "saveOrder",
    order: { ...order, date: "9999-12-31", expectedDate: "" },
  });
  const futureId = future.orders[0]!.id;
  NodeAssert.throws(() => save(future, { type: "confirmOrder", id: futureId }), /future/);
  const stopped = save(future, { type: "cancelOrder", id: futureId });
  const draft = save(stopped, { type: "saveOrder", order });
  const { id, number } = draft.orders[1]!;
  NodeAssert.equal(number, "PO-00002");
  NodeAssert.throws(() => save(draft, { type: "convertOrder", id }), /Confirm/);
  const confirmed = save(draft, { type: "confirmOrder", id });
  NodeAssert.throws(() => save(confirmed, { type: "saveOrder", id, order }), /draft/);
  NodeAssert.throws(() => save(confirmed, { type: "confirmOrder", id }), /draft/);
  const cancelled = save(confirmed, { type: "cancelOrder", id });
  NodeAssert.deepEqual(
    cancelled.orders.map((entry) => entry.status),
    ["cancelled", "cancelled"],
  );
  for (const type of ["confirmOrder", "cancelOrder", "convertOrder"] as const)
    NodeAssert.throws(() => save(cancelled, { type, id }), /cancelled/);
  NodeAssert.throws(() => save(cancelled, { type: "saveOrder", id, order }), /draft/);
  NodeAssert.equal(cancelled.postings.length, 0);
  NodeAssert.equal(cancelled.invoices.length, 0);
});

NodeTest.test(
  "conversion is retry-safe, only draft deletion restores eligibility and only issue posts",
  (t) => {
    const { books, order, save, ledger } = setup(t);
    const draft = save(books, { type: "saveOrder", order });
    const original = draft.orders[0]!;
    const { id } = original;
    const confirmed = save(draft, { type: "confirmOrder", id });
    const supplier = books.parties[0]!;
    const blocked = save(confirmed, {
      type: "saveParty",
      id: supplier.id,
      party: { ...supplier, role: "customer" },
    });
    const convert = { type: "convertOrder", id } as const;
    NodeAssert.throws(() => save(blocked, convert), /contact/);
    NodeAssert.deepEqual(ledger.read(books.company!.id), blocked);
    const ready = save(blocked, {
      type: "saveParty",
      id: supplier.id,
      party: { ...supplier, name: "Updated" },
    });
    const converted = save(ready, convert, "convert");
    NodeAssert.deepEqual(save(ready, convert, "convert"), converted);
    NodeAssert.throws(() => save(ready, convert), /changed/);
    NodeAssert.throws(() => save(converted, convert), /linked/);
    NodeAssert.throws(() => save(converted, { type: "cancelOrder", id }), /linked/);
    const bill = converted.invoices[0]!;
    NodeAssert.deepEqual(converted.orders, [
      { ...original, status: "converted", invoiceId: bill.id },
    ]);
    NodeAssert.equal(bill.party.name, "Updated");
    NodeAssert.equal(bill.purchaseOrderId, id);
    NodeAssert.equal(bill.kind, "purchase");
    NodeAssert.equal(bill.status, "draft");
    NodeAssert.equal(bill.number, "");
    NodeAssert.equal(bill.reference, "");
    NodeAssert.equal(bill.taxMode, "interstate");
    NodeAssert.equal(bill.placeOfSupply, order.placeOfSupply);
    NodeAssert.equal(bill.shipTo, order.shipTo);
    NodeAssert.equal(bill.total, original.total);
    NodeAssert.deepEqual(bill.items, original.items);
    NodeAssert.equal(converted.postings.length, 0);
    const onHand = (b: Books) => stockBalances(b).get(b.stockItems[0]!.id)!.onHand;
    NodeAssert.equal(onHand(converted), 4n);
    const removed = save(converted, { type: "deleteDraft", id: bill.id });
    NodeAssert.deepEqual(removed.orders, confirmed.orders);
    NodeAssert.equal(removed.invoices.length, 0);
    const again = save(removed, convert);
    const replacement = again.invoices[0]!;
    NodeAssert.notEqual(replacement.id, bill.id);
    const edit = { type: "saveInvoice", id: replacement.id, issue: false } as const;
    NodeAssert.throws(
      () => save(again, { ...edit, invoice: { ...replacement, partyId: "other" } }),
      /supplier/,
    );
    const invoice = { ...replacement, reference: "V-01", purchaseOrderId: "forged" };
    const edited = save(again, { ...edit, invoice });
    NodeAssert.equal(edited.invoices[0]!.purchaseOrderId, id);
    NodeAssert.equal(onHand(edited), 4n);
    const issued = save(edited, { ...edit, issue: true, invoice });
    NodeAssert.equal(issued.invoices[0]!.purchaseOrderId, id);
    NodeAssert.equal(issued.invoices[0]!.number, "IN-PUR-00001");
    NodeAssert.deepEqual(issued.orders, again.orders);
    NodeAssert.deepEqual(
      issued.postings.map((p) => [p.account, p.debit - p.credit]),
      [
        ["Payables", -29145],
        ["Purchases", 24700],
        ["Input tax", 4445],
      ],
    );
    NodeAssert.equal(onHand(issued), 6n);
    NodeAssert.throws(() => save(issued, convert), /linked/);
    NodeAssert.throws(() => save(issued, { type: "deleteDraft", id: replacement.id }), /draft/);
    const voided = save(issued, { type: "voidInvoice", id: replacement.id });
    NodeAssert.throws(() => save(voided, convert), /linked/);
    NodeAssert.equal(onHand(voided), 4n);
  },
);
