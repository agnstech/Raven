import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import { emptyDetails, today, type Books, type Command } from "../books.ts";
import { stockBalances } from "../inventory.ts";
import { Ledger } from "./ledger.ts";

for (const kind of ["sale", "purchase"] as const)
  NodeTest.test(kind + " partial fulfillment, reservations and stock", (t) => {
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
      details: { ...emptyDetails, name: "Demo", taxId: "29ACGPI2251K1ZJ" },
      prefix: "DE",
    });
    save({ type: "saveParty", party: { ...emptyDetails, name: "Example", role: "both" } });
    const stock = save({
      type: "saveStockItem",
      item: {
        sku: "P",
        name: "Paper",
        unit: "pack",
        rate: 500,
        taxBps: 0,
        openingQty: 10,
        reorderLevel: 1,
      },
    }).stockItems[0]!;
    const input = {
      date: today(),
      partyId: books!.parties[0]!.id,
      reference: "",
      notes: "",
      terms: "",
      taxMode: "none" as const,
      items: [
        { itemId: stock.id, description: "Paper", unit: "pack", rate: 500, taxBps: 0, quantity: 5 },
      ],
    };
    const sale = kind === "sale";
    const id = sale
      ? save({ type: "saveQuotation", quotation: { ...input, validUntil: today() } }).quotations[0]!
          .id
      : save({ type: "saveOrder", order: { ...input, expectedDate: "" } }).orders[0]!.id;
    const move = { type: "recordFulfillment", kind, id, quantities: [3] } as const;
    const record = (n: number) => save({ ...move, quantities: [n] });
    NodeAssert.throws(() => record(1));
    if (sale) {
      save({ type: "setQuotationStatus", id, status: "sent" });
      save({ type: "setQuotationStatus", id, status: "accepted" });
      save({ type: "startSalesOrder", id });
    } else save({ type: "confirmOrder", id });
    const next = record(3);
    const movementId = (sale ? next.quotations : next.orders)[0]!.fulfillments![0]!.id;
    const onHand = () => stockBalances(books).get(stock.id)!.onHand;
    NodeAssert.equal(onHand(), sale ? 7n : 13n);
    NodeAssert.equal(next.postings.length, 0);
    NodeAssert.throws(() => record(3));
    NodeAssert.throws(() => save({ type: sale ? "convertQuotation" : "convertOrder", id }));
    const bill = (n: number) =>
      save({ type: "billFulfillment", id, kind, movementId, quantities: [n] }).invoices.at(-1)!;
    const cancel = {
      type: "voidFulfillment",
      id,
      kind,
      movementId,
      reason: "Recorded twice",
    } as const;
    const draft = bill(2);
    NodeAssert.throws(() => save(cancel), /linked drafts/);
    NodeAssert.throws(() => bill(2));
    NodeAssert.throws(() =>
      save({
        type: "saveInvoice",
        id: draft.id,
        issue: true,
        invoice: { ...draft, items: input.items },
      }),
    );
    save({ type: "deleteDraft", id: draft.id });
    const replacement = bill(2);
    save({ type: "saveInvoice", id: replacement.id, issue: true, invoice: replacement });
    NodeAssert.equal(onHand(), sale ? 7n : 13n);
    save({ type: "voidInvoice", id: replacement.id });
    NodeAssert.equal(onHand(), sale ? 7n : 13n);
    bill(2);
    bill(1);
    NodeAssert.throws(() => bill(1));
    record(2);
    NodeAssert.equal(onHand(), sale ? 5n : 15n);
    NodeAssert.throws(() => record(1));
    NodeAssert.equal(books!.audit.at(-1)?.action, "recordFulfillment");
    const last = (sale ? books!.quotations : books!.orders)[0]!.fulfillments!.at(-1)!;
    const reverse = { ...cancel, movementId: last.id };
    NodeAssert.throws(() => save({ ...reverse, reason: " " }));
    save(reverse);
    NodeAssert.equal(onHand(), sale ? 7n : 13n);
    NodeAssert.throws(() => save(reverse));
    NodeAssert.throws(() =>
      save({ type: "billFulfillment", id, kind, movementId: last.id, quantities: [1] }),
    );
    record(2);
    NodeAssert.equal(onHand(), sale ? 5n : 15n);
  });
