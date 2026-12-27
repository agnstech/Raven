import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeCrypto from "node:crypto";
import { emptyDetails, type Books, type Command, type DocumentInput } from "../books.ts";
import { stockBalances, stockHistory } from "../inventory.ts";
import { readBookPages } from "../bookPages.ts";
import { Ledger, Problem } from "./ledger.ts";

const item = {
  name: "Cotton rolls",
  sku: "CT-42",
  unit: "roll",
  openingQty: 6,
  reorderLevel: 3,
  rate: 12345,
  taxBps: 500,
};

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  function save(books: Books | null, command: Command) {
    return ledger.execute({
      companyId: books?.company?.id ?? null,
      revision: books?.revision ?? 0,
      requestId: NodeCrypto.randomUUID(),
      command,
    });
  }
  function create(name: string) {
    const initial = save(null, {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
      prefix: "INV",
    });
    const withParty = save(initial, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Contact", role: "both" },
    });
    return save(withParty, { type: "saveStockItem", item });
  }
  return { save, create, ledger };
}

function sale(books: Books): DocumentInput {
  const line = {
    description: item.name,
    quantity: 4,
    rate: item.rate,
    taxBps: item.taxBps,
    unit: item.unit,
  };
  const itemId = books.stockItems[0]!.id;
  return {
    kind: "sale",
    partyId: books.parties[0]!.id,
    date: "2026-04-05",
    dueDate: "2026-04-05",
    reference: "",
    notes: "",
    items: [{ ...line, itemId }, line, { ...line, itemId, quantity: 3, rate: 8000 }],
  };
}

NodeTest.test(
  "company-scoped SKUs and document references reject duplicates, foreign IDs and mismatched units",
  (t) => {
    const { create, save } = setup(t);
    const a = create("North");
    const b = create("South");
    const foreign = b.stockItems[0]!.id;
    NodeAssert.throws(() => save(a, { type: "saveStockItem", id: foreign, item }), Problem);
    NodeAssert.throws(
      () => save(a, { type: "saveStockItem", item: { ...item, sku: " ct-42 " } }),
      /SKU/,
    );
    for (const patch of [{ itemId: foreign }, { itemId: "" }, { unit: "box" }]) {
      const invoice = sale(a);
      Object.assign(invoice.items[0]!, patch);
      NodeAssert.throws(() => save(a, { type: "saveInvoice", invoice, issue: false }), Problem);
    }
    const edited = save(a, {
      type: "saveStockItem",
      id: a.stockItems[0]!.id,
      item: { ...item, name: "New name" },
    });
    NodeAssert.equal(edited.stockItems.length, 1);
    NodeAssert.equal(edited.stockItems[0]!.name, "New name");
    NodeAssert.equal(edited.postings.length, 0);
  },
);

NodeTest.test("rejects malformed item masters before persistence", (t) => {
  const { create, save } = setup(t);
  const books = create("North");
  for (const change of [
    { sku: " " },
    { hsn: "123" },
    { hsn: "12345" },
    { hsn: "0102X3" },
    { hsn: "010203040" },
    { name: "" },
    { unit: " " },
    { openingQty: -1 },
    { reorderLevel: 1.1 },
    { rate: Number.MAX_SAFE_INTEGER + 1 },
    { taxBps: 10001 },
    { taxBps: -1 },
  ]) {
    NodeAssert.throws(
      () =>
        save(books, {
          type: "saveStockItem",
          id: books.stockItems[0]!.id,
          item: { ...item, ...change },
        }),
      Problem,
    );
  }
});

NodeTest.test(
  "stock HSN defaults preserve leading zeros, historical lines and older client edits",
  (t) => {
    const { create, save } = setup(t);
    let books = create("North");
    const id = books.stockItems[0]!.id;
    function update(hsn?: string) {
      books = save(books, {
        type: "saveStockItem",
        id,
        item: { ...item, ...(hsn === undefined ? {} : { hsn }) },
      });
      return books.stockItems[0]!.hsn;
    }
    NodeAssert.equal(update("0102"), "0102");
    NodeAssert.equal(update(), "0102");
    const invoice = sale(books);
    invoice.items[0]!.hsn = books.stockItems[0]!.hsn!;
    books = save(books, { type: "saveInvoice", invoice, issue: true });
    const postings = books.postings;
    NodeAssert.equal(update("010201"), "010201");
    NodeAssert.equal(update("01020102"), "01020102");
    NodeAssert.equal(update(""), undefined);
    NodeAssert.equal(books.invoices[0]!.items[0]!.hsn, "0102");
    NodeAssert.deepEqual(books.postings, postings);
  },
);

NodeTest.test(
  "only issued linked lines move stock, grouped by document and ordered by date",
  (t) => {
    const { create, save } = setup(t);
    let books = create("North");
    const id = books.stockItems[0]!.id;
    const balance = () => stockBalances(books).get(id)!;
    const invoice = sale(books);
    books = save(books, { type: "saveInvoice", issue: false, invoice });
    NodeAssert.equal(balance().onHand, 6n);
    NodeAssert.equal(books.invoices[0]!.items[0]!.itemId, id);
    NodeAssert.equal(books.invoices[0]!.items[1]!.itemId, undefined);
    NodeAssert.throws(
      () => save(books, { type: "saveStockItem", id, item: { ...item, unit: "box" } }),
      /unit/,
    );
    const saleId = books.invoices[0]!.id;
    books = save(books, { type: "saveInvoice", id: saleId, invoice, issue: true });
    NodeAssert.equal(balance().onHand, -1n);
    books = save(books, {
      type: "saveStockItem",
      id,
      item: { ...item, sku: "CT-43", name: "Renamed", rate: 45, taxBps: 0 },
    });
    NodeAssert.equal(balance().onHand, -1n);
    const frozen = books.invoices[0]!.items[0]!;
    NodeAssert.equal(frozen.description, item.name);
    NodeAssert.equal(frozen.rate, item.rate);
    NodeAssert.equal(frozen.taxBps, item.taxBps);
    books = save(books, {
      type: "saveInvoice",
      issue: true,
      invoice: {
        ...invoice,
        kind: "purchase",
        date: "2026-04-01",
        items: [invoice.items[0]!],
      },
    });
    NodeAssert.equal(balance().onHand, 3n);
    NodeAssert.deepEqual(
      stockHistory(balance()).map((m) => [m.invoice.kind, m.change, m.onHand]),
      [
        ["purchase", 4n, 10n],
        ["sale", -7n, 3n],
      ],
    );
    books = save(books, { type: "voidInvoice", id: saleId });
    NodeAssert.equal(balance().onHand, 10n);
    NodeAssert.equal(balance().movements.length, 1);
    books = save(books, { type: "voidInvoice", id: books.invoices[1]!.id });
    NodeAssert.equal(balance().onHand, 6n);
    NodeAssert.equal(balance().movements.length, 0);
  },
);

NodeTest.test(
  "loading batches keeps same-day purchases ahead of a draft issued later",
  async (t) => {
    const { ledger, create, save } = setup(t);
    let books = create("Batch order");
    const invoice = sale(books);
    books = save(books, { type: "saveInvoice", issue: false, invoice });
    const id = books.invoices[0]!.id;
    books = save(books, {
      type: "saveInvoice",
      issue: true,
      invoice: { ...invoice, kind: "purchase", items: [invoice.items[0]!] },
    });
    books = save(books, { type: "saveInvoice", id, issue: true, invoice });
    const loaded = await readBookPages(
      new Response([...ledger.readJson(books.company!.id, true)].join("")),
    );
    const balance = stockBalances(loaded).get(books.stockItems[0]!.id)!;
    NodeAssert.deepEqual(
      stockHistory(balance).map((m) => [m.invoice.kind, m.onHand]),
      [
        ["purchase", 10n],
        ["sale", 3n],
      ],
    );
  },
);

NodeTest.test("future purchases and sales can be drafted but cannot move stock or post", (t) => {
  const { create, save } = setup(t);
  for (const kind of ["sale", "purchase"] as const) {
    const books = create(kind);
    const invoice = { ...sale(books), kind, date: "9999-12-31", dueDate: "9999-12-31" };
    const draft = save(books, { type: "saveInvoice", invoice, issue: false });
    NodeAssert.throws(
      () => save(draft, { type: "saveInvoice", id: draft.invoices[0]!.id, invoice, issue: true }),
      /Future documents/,
    );
    NodeAssert.equal(stockBalances(draft).get(books.stockItems[0]!.id)!.onHand, 6n);
    NodeAssert.equal(draft.postings.length, 0);
  }
});
