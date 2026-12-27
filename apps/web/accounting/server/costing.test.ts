import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command, type DocumentInput } from "../books.ts";
import { valuationCsv, valuationReport, valueStock } from "../costing.ts";
import { stockBalances } from "../inventory.ts";
import { Ledger, Problem } from "./ledger.ts";

function setup(t: NodeTest.TestContext, openingQty = 0, openingUnitCost?: number) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  let books: Books;
  function save(command: Command) {
    books = ledger.execute({
      companyId: books?.company?.id ?? null,
      revision: books?.revision ?? 0,
      requestId: NodeCrypto.randomUUID(),
      command,
    });
    return books;
  }
  save({
    type: "createCompany",
    details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Shop" },
    prefix: "INV",
  });
  const partyId = save({
    type: "saveParty",
    party: { ...emptyDetails, role: "both", name: "Contact" },
  }).parties[0]!.id;
  const item = {
    name: "Pencils",
    sku: "P-01",
    unit: "box",
    openingQty,
    reorderLevel: 0,
    rate: 99999,
    taxBps: 1800,
    ...(openingUnitCost === undefined ? {} : { openingUnitCost }),
  };
  const id = save({ type: "saveStockItem", item }).stockItems[0]!.id;
  function document(
    kind: DocumentInput["kind"],
    day: number,
    ...lines: [number, number][]
  ): DocumentInput {
    const date = "2026-04-" + String(day).padStart(2, "0");
    return {
      kind,
      date,
      dueDate: date,
      partyId,
      reference: "",
      notes: "",
      items: lines.map(([quantity, rate]) => ({
        itemId: id,
        description: item.name,
        unit: item.unit,
        quantity,
        rate,
        taxBps: 1800,
      })),
    };
  }
  const issue = (invoice: DocumentInput) => save({ type: "saveInvoice", issue: true, invoice });
  const report = (asOf = "2026-04-30", search = "") =>
    valuationReport(stockBalances(books).values(), asOf, search);
  const history = () => valueStock(stockBalances(books).get(id)!).movements;
  return { item, id, save, document, issue, report, history };
}

NodeTest.test(
  "weights linked units at issued purchase rates before GST and applies an inclusive date",
  (t) => {
    const { issue, document, report } = setup(t);
    // TallyPrime's pencil example: 500 boxes for ₹82,000, or ₹164 per box.
    issue(document("purchase", 4, [100, 15000]));
    const purchase = document("purchase", 1, [100, 12000], [100, 15000]);
    purchase.items.push({ description: "Shipping", quantity: 1, rate: 3000, taxBps: 1800 });
    issue(purchase);
    issue(document("purchase", 3, [200, 20000]));
    NodeAssert.equal(report("2026-04-01").closing, 2700000n);
    NodeAssert.equal(report().rows[0]!.average, 16400n);
    NodeAssert.equal(report().closing, 8200000n);
  },
);

NodeTest.test(
  "issues same-day drafts in posting order, recalculates after a void and ignores sale prices",
  (t) => {
    const { save, document, issue, report, history } = setup(t, 2, 100);
    const invoice = document("sale", 2, [1, 9900], [2, 20000]);
    const id = save({ type: "saveInvoice", issue: false, invoice }).invoices[0]!.id;
    issue(document("purchase", 2, [2, 200]));
    NodeAssert.equal(report().closing, 600n);
    save({ type: "saveInvoice", id, invoice, issue: true });
    issue(document("purchase", 3, [1, 300]));
    // 4 units at ₹1.50, sell 3 at cost ₹4.50, then buy 1 at ₹3.
    NodeAssert.deepEqual(
      history().map((line) => line.value),
      [600n, 150n, 450n],
    );
    NodeAssert.equal(report().rows[0]!.saleCost, 450n);
    NodeAssert.equal(report().rows[0]!.average, 225n);
    save({ type: "voidInvoice", id });
    NodeAssert.equal(report().closing, 900n);
  },
);

NodeTest.test("rounds half up once per sale and clears the last paise on depletion", (t) => {
  const { issue, document, history } = setup(t);
  issue(document("purchase", 1, [2, 1], [2, 2]));
  issue(document("sale", 2, [1, 50], [1, 60]));
  issue(document("sale", 3, [1, 50]));
  issue(document("sale", 4, [1, 50]));
  // 6p / 4 units. Relieve 3p together, then 1.5p rounds to 2p and 1p remains.
  NodeAssert.deepEqual(
    history().map((line) => [line.cost, line.value]),
    [
      [6n, 6n],
      [3n, 3n],
      [2n, 1n],
      [1n, 0n],
    ],
  );
});

NodeTest.test(
  "active notes use their own date and linked quantities, reversals remove the original movement",
  (t) => {
    const { issue, document, save, report, history, id } = setup(t, 2, 100);
    const purchase = document("purchase", 1, [2, 200]);
    purchase.items.push({ description: "Freight", quantity: 1, rate: 1000, taxBps: 1800 });
    const purchaseId = issue(purchase).invoices[0]!.id;
    const saleId = issue(document("sale", 2, [2, 10000])).invoices[1]!.id;
    issue(document("purchase", 3, [2, 450]));
    const credit = save({
      type: "issueNote",
      invoiceId: saleId,
      date: "2026-04-04",
      reason: "Returned box",
      lines: [{ index: 0, quantity: 1 }],
    }).notes[0]!;
    const debit = save({
      type: "issueNote",
      invoiceId: purchaseId,
      date: "2026-04-05",
      reason: "Damaged box",
      lines: [
        { index: 0, quantity: 1 },
        { index: 1, quantity: 1 },
      ],
    }).notes[1]!;
    // Restore the original 150p cost, even though the new average is 300p and the sale rate 10,000p.
    NodeAssert.equal(report("2026-04-03").closing, 1200n);
    NodeAssert.equal(report("2026-04-04").closing, 1350n);
    const row = report().rows[0]!;
    NodeAssert.deepEqual(
      [row.received, row.purchases, row.sold, row.saleCost, row.value],
      [3n, 1100n, 1n, 150n, 1150n],
    );
    NodeAssert.deepEqual(
      history()
        .slice(-2)
        .map((m) => [m.document.number, m.change, m.onHand]),
      [
        [credit.number, 1n, 5n],
        [debit.number, -1n, 4n],
      ],
    );
    const reversed = save({ type: "reverseNote", id: credit.id });
    NodeAssert.equal(stockBalances(reversed).get(id)!.onHand, 3n);
    NodeAssert.equal(report("2026-04-04").closing, 1200n);
    NodeAssert.equal(report().closing, 1000n);
    save({ type: "reverseNote", id: debit.id });
    NodeAssert.equal(report().closing, 1200n);
    NodeAssert.equal(history().length, 3);
  },
);

NodeTest.test(
  "same-day partial customer returns restore the original cost down to the last paise",
  (t) => {
    const { issue, document, save, report, history } = setup(t);
    issue(document("purchase", 1, [1, 1], [1, 2]));
    const invoiceId = issue(document("sale", 2, [2, 100])).invoices[1]!.id;
    const note: Command = {
      type: "issueNote",
      invoiceId,
      date: "2026-04-02",
      reason: "Return",
      lines: [{ index: 0, quantity: 1 }],
    };
    save(note);
    issue(document("purchase", 2, [1, 100]));
    save(note);
    NodeAssert.deepEqual(
      history().map((m) => m.value),
      [3n, 0n, 2n, 102n, 103n],
    );
    NodeAssert.equal(report().rows[0]!.saleCost, 0n);
  },
);

NodeTest.test(
  "a supplier return beyond remaining pool value flags the balance instead of going negative",
  (t) => {
    const { issue, document, save, report } = setup(t, 2, 0);
    const invoiceId = issue(document("purchase", 1, [1, 300])).invoices[0]!.id;
    issue(document("sale", 2, [1, 100]));
    save({
      type: "issueNote",
      invoiceId,
      date: "2026-04-03",
      reason: "Return",
      lines: [{ index: 0, quantity: 1 }],
    });
    NodeAssert.equal(report().rows[0]!.onHand, 1n);
    NodeAssert.equal(report().closing, null);
    NodeAssert.equal(report().flagged, 1);
  },
);

NodeTest.test(
  "unknown costs stay unknown until depletion, explicit zero is valid, edits never post",
  (t) => {
    const { item, id, save, report, issue, document } = setup(t, 1);
    for (const openingUnitCost of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      NodeAssert.throws(
        () => save({ type: "saveStockItem", id, item: { ...item, openingUnitCost } }),
        Problem,
      );
    }
    NodeAssert.equal(report().closing, null);
    const free = save({ type: "saveStockItem", id, item: { ...item, openingUnitCost: 0 } });
    NodeAssert.deepEqual(free.postings, []);
    NodeAssert.equal(report().closing, 0n);
    save({ type: "saveStockItem", id, item });
    issue(document("purchase", 1, [2, 100]));
    NodeAssert.equal(report().closing, null);
    issue(document("sale", 2, [3, 100]));
    issue(document("purchase", 3, [2, 200]));
    NodeAssert.equal(report().rows[0]!.saleCost, null);
    NodeAssert.equal(report().closing, 400n);
  },
);

NodeTest.test(
  "backorders exclude unpriced stock, then value only the surplus of a covering receipt",
  (t) => {
    const { issue, document, report } = setup(t);
    issue(document("sale", 1, [4, 10000]));
    issue(document("purchase", 2, [1, 200]));
    NodeAssert.equal(report().rows[0]!.onHand, -3n);
    NodeAssert.equal(report().excluded, 1);
    NodeAssert.equal(report().closing, null);
    issue(document("purchase", 3, [2, 100], [2, 200]));
    NodeAssert.equal(report().closing, 150n);
    NodeAssert.equal(report().flagged, 1);
    NodeAssert.equal(report().rows[0]!.saleCost, null);
  },
);

NodeTest.test(
  "exports exact large amounts and filtered rows, escapes formulas and leaves unknowns blank",
  (t) => {
    const { item, save, report } = setup(t, 1);
    save({
      type: "saveStockItem",
      item: {
        ...item,
        sku: "=1+2",
        hsn: "010203",
        name: 'Large, "blue"',
        openingUnitCost: Number.MAX_SAFE_INTEGER,
        openingQty: 3,
      },
    });
    NodeAssert.equal(report().closing, 27021597764222973n);
    NodeAssert.equal(report().excluded, 1);
    const csv = valuationCsv(report("2026-04-10", "blue"));
    NodeAssert.equal(valuationCsv(report("2026-04-10", "010203")), csv);
    NodeAssert.match(csv, /"2026-04-10","'=1\+2","Large, ""blue"""/);
    NodeAssert.match(csv, /,270215977642229\.73,/);
    NodeAssert.doesNotMatch(csv, /P-01/);
    NodeAssert.match(valuationCsv(report()), /,1,,,"Missing opening cost"/);
  },
);
