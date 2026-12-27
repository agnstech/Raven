import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command, type DocumentInput } from "../books.ts";
import { inventoryReconciliation } from "../inventoryReconciliation.ts";
import { Ledger } from "./ledger.ts";

const date = (day: number) => "2025-04-" + String(day).padStart(2, "0");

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
    details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Test" },
    prefix: "INV",
  });
  const partyId = save({
    type: "saveParty",
    party: { ...emptyDetails, role: "both", name: "Contact" },
  }).parties[0]!.id;
  const item = {
    name: "Box",
    sku: "BOX",
    unit: "pcs",
    openingQty,
    reorderLevel: 0,
    rate: 999,
    taxBps: 1800,
    ...(openingUnitCost === undefined ? {} : { openingUnitCost }),
  };
  const itemId = save({ type: "saveStockItem", item }).stockItems[0]!.id;
  function issue(
    kind: DocumentInput["kind"],
    day: number,
    quantity: number,
    rate: number,
    freight = false,
  ) {
    const invoice: DocumentInput = {
      kind,
      date: date(day),
      dueDate: date(day),
      partyId,
      reference: "",
      notes: "",
      items: [{ itemId, description: item.name, unit: item.unit, quantity, rate, taxBps: 1800 }],
    };
    if (freight)
      invoice.items.push({ description: "Freight", quantity: 2, rate: 50, taxBps: 1800 });
    return save({ type: "saveInvoice", issue: true, invoice }).invoices.at(-1)!.id;
  }
  const report = (from = "", to = date(30)) => inventoryReconciliation(books, { from, to });
  return { report, save, issue, item, books: () => books };
}

NodeTest.test(
  "reconciles period purchases, unlinked lines and returns against actual P&L postings",
  (t) => {
    const { issue, save, report, books } = setup(t, 2, 100);
    const purchase = issue("purchase", 1, 2, 200, true);
    const sale = issue("sale", 2, 2, 1000);
    issue("purchase", 3, 2, 300, true);
    save({
      type: "issueNote",
      invoiceId: sale,
      date: date(4),
      reason: "Return",
      lines: [{ index: 0, quantity: 1 }],
    });
    const debit = save({
      type: "issueNote",
      invoiceId: purchase,
      date: date(5),
      reason: "Return",
      lines: [
        { index: 0, quantity: 1 },
        { index: 1, quantity: 1 },
      ],
    }).notes.at(-1)!;
    issue("sale", 6, 10, 1000);
    const before = structuredClone(books());
    const r = report(date(3), date(5));
    NodeAssert.deepEqual(
      [r.opening, r.purchases, r.costOfSales, r.closing, r.difference],
      [300n, 400n, -150n, 850n, 0n],
    );
    NodeAssert.deepEqual(
      [r.posted, r.unlinked, r.purchaseDifference, r.mismatches],
      [450n, 50n, 0n, 0],
    );
    NodeAssert.deepEqual([r.profit, r.adjustment, r.estimatedProfit], [-1450n, 550n, -900n]);
    NodeAssert.equal(r.details.find((bill) => bill.id === purchase)?.unlinked, -50n);
    NodeAssert.deepEqual(structuredClone(books()), before);
    save({ type: "reverseNote", id: debit.id });
    const reversed = report(date(3), date(5));
    NodeAssert.deepEqual(
      [reversed.posted, reversed.unlinked, reversed.closing, reversed.mismatches],
      [700n, 100n, 1050n, 0],
    );
  },
);

NodeTest.test(
  "missing opening costs block totals even with other known items, explicit zero is valid",
  (t) => {
    const { report, save, item } = setup(t, 2);
    const known = save({
      type: "saveStockItem",
      item: { ...item, sku: "OTHER", openingUnitCost: 100 },
    });
    const r = report();
    NodeAssert.deepEqual(
      [r.opening, r.costOfSales, r.closing, r.difference, r.estimatedProfit],
      [null, null, null, null, null],
    );
    NodeAssert.equal(r.rows[1]!.closing, 200n);
    NodeAssert.match(r.rows[0]!.issue, /Missing opening cost/);
    save({
      type: "saveStockItem",
      id: known.stockItems[0]!.id,
      item: { ...item, openingUnitCost: 0 },
    });
    NodeAssert.equal(report().closing, 200n);
    NodeAssert.equal(report().estimatedProfit, 0n);
  },
);

NodeTest.test(
  "a covering receipt values the surplus without backfilling a negative period",
  (t) => {
    const { report, issue } = setup(t);
    issue("sale", 1, 1, 900);
    issue("purchase", 2, 3, 100);
    issue("sale", 3, 1, 200);
    NodeAssert.equal(report("", date(1)).closing, null);
    const r = report(date(2), date(2));
    NodeAssert.deepEqual(
      [r.opening, r.costOfSales, r.closing, r.adjustment],
      [null, null, 200n, null],
    );
    NodeAssert.equal(report().rows[0]!.issue, "Negative stock");
    NodeAssert.equal(report().costOfSales, null);
    const clean = report(date(3));
    NodeAssert.deepEqual(
      [clean.opening, clean.costOfSales, clean.closing, clean.estimatedProfit],
      [200n, 100n, 100n, 100n],
    );
  },
);

NodeTest.test("unlinked costs stay in profit and loss without any stock items", (t) => {
  const { books, save } = setup(t);
  const invoice: DocumentInput = {
    kind: "purchase",
    date: date(1),
    dueDate: date(1),
    partyId: books().parties[0]!.id,
    reference: "",
    notes: "",
    items: [{ description: "Freight", quantity: 2, rate: 55, taxBps: 1800 }],
  };
  save({ type: "saveInvoice", issue: false, invoice });
  const issued = save({ type: "saveInvoice", issue: true, invoice }).invoices.at(-1)!;
  const report = () =>
    inventoryReconciliation({ ...books(), stockItems: [] }, { from: "", to: date(1) });
  const r = report();
  NodeAssert.deepEqual(
    [r.posted, r.unlinked, r.purchases, r.estimatedProfit],
    [110n, 110n, 0n, -110n],
  );
  NodeAssert.equal(r.details[0]!.id, issued.id);
  save({ type: "voidInvoice", id: issued.id });
  NodeAssert.deepEqual(report().details, []);
  NodeAssert.equal(report().estimatedProfit, 0n);
});

NodeTest.test("archived custom expenses remain in posted and stock-adjusted profit", (t) => {
  const { save, issue, report } = setup(t);
  issue("purchase", 1, 2, 200);
  issue("sale", 2, 1, 1000);
  const name = "Office rent";
  const account = save({ type: "createAccount", name, group: "Expenses" }).customAccounts![0]!;
  const voucher = save({
    type: "postVoucher",
    voucher: {
      kind: "expense",
      date: date(2),
      memo: name,
      reference: "",
      lines: [
        { account: name, debit: 125, credit: 0 },
        { account: "Bank", debit: 0, credit: 125 },
      ],
    },
  }).vouchers[0]!;
  save({ type: "setAccountArchived", id: account.id, archived: true });
  const archived = report(date(1), date(2));
  NodeAssert.deepEqual(
    [archived.profit, archived.adjustment, archived.estimatedProfit],
    [475n, 200n, 675n],
  );
  save({ type: "reverseVoucher", id: voucher.id });
  const reversed = report(date(1), date(2));
  NodeAssert.deepEqual(
    [reversed.profit, reversed.adjustment, reversed.estimatedProfit],
    [600n, 200n, 800n],
  );
});

NodeTest.test("offsetting bill discrepancies do not appear reconciled", (t) => {
  const { books, issue, report } = setup(t);
  issue("purchase", 1, 1, 100);
  issue("purchase", 2, 1, 200);
  const lines = books().postings.filter((line) => line.account === "Purchases");
  lines[0]!.debit += 1;
  lines[1]!.debit -= 1;
  const r = report();
  NodeAssert.deepEqual([r.purchaseDifference, r.mismatches, r.estimatedProfit], [0n, 2, null]);
});

NodeTest.test(
  "a supplier return clearing units at a different cost leaves a visible stock difference",
  (t) => {
    const { report, issue, save } = setup(t, 1, 100);
    const invoiceId = issue("purchase", 1, 1, 300);
    issue("sale", 2, 1, 900);
    save({
      type: "issueNote",
      invoiceId,
      date: date(3),
      reason: "Return",
      lines: [{ index: 0, quantity: 1 }],
    });
    const r = report();
    NodeAssert.deepEqual(
      [r.closing, r.difference, r.issues, r.estimatedProfit],
      [0n, -100n, 1, null],
    );
  },
);
