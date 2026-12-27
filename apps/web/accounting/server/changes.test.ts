import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { defaultTemplate, emptyDetails, today, type Books, type Command } from "../books.ts";
import { mergeChanges } from "../changes.ts";
import { readBookPages } from "../bookPages.ts";
import { Ledger } from "./ledger.ts";

function wire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const created = ledger.execute(
    {
      companyId: null,
      revision: 0,
      requestId: "create",
      command: {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Shop" },
        prefix: "INV",
      },
    },
    "changes-v1",
  );
  NodeAssert.ok("company" in created && created.company);
  const companyId = created.company.id;
  const initial = wire(created);
  let books: Books = initial;
  function save(command: Command) {
    const { revision } = books;
    const request = { companyId, revision, requestId: "save-" + revision, command };
    const result = wire(ledger.execute(request, "changes-v1"));
    NodeAssert.ok("kind" in result && result.kind === "changes-v1", command.type);
    const before = structuredClone(books);
    const merged = mergeChanges(books, result);
    NodeAssert.deepEqual(books, before);
    const full = wire(ledger.read(companyId));
    NodeAssert.deepEqual(merged, full);
    NodeAssert.deepEqual(JSON.parse([...ledger.readJson(companyId)].join("")), full);
    books = merged;
    return { books, request, result };
  }
  return { ledger, initial, save };
}

const party = { ...emptyDetails, name: "Trader", role: "both" } as const;

function documentFields(partyId: string) {
  return {
    partyId,
    date: today(),
    taxMode: "local" as const,
    reference: "",
    notes: "",
    terms: "",
    items: [{ description: "Ribbon", quantity: 2, rate: 10000, taxBps: 1800 }],
  };
}

NodeTest.test(
  "profile, account and frozen logo changes match full books through draft edits and deletion",
  (t) => {
    const { save } = setup(t);
    save({
      type: "updateCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "New Shop" },
      prefix: "NEW",
    });
    const account = save({ type: "createAccount", name: "Freight", group: "Expenses" });
    save({ type: "setAccountArchived", id: account.books.customAccounts![0]!.id, archived: true });
    const logo =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    save({ type: "saveTemplate", template: { ...defaultTemplate, logo } });
    const { books } = save({ type: "saveParty", party });
    const fields = documentFields(books.parties[0]!.id);
    const quotation = { ...fields, validUntil: fields.date };
    const draft = save({ type: "saveQuotation", quotation });
    const { id, company } = draft.books.quotations[0]!;
    NodeAssert.equal(draft.books.logos?.[company.template.logo!], logo);
    save({ type: "saveQuotation", id, quotation: { ...quotation, notes: "Edited" } });
    save({ type: "deleteQuotation", id });
  },
);

NodeTest.test(
  "conversion and draft deletion keep both sides of quotation and purchase order links in sync",
  (t) => {
    const { save } = setup(t);
    const { books } = save({ type: "saveParty", party });
    const fields = documentFields(books.parties[0]!.id);
    const quote = save({
      type: "saveQuotation",
      quotation: { ...fields, validUntil: fields.date },
    });
    const id = quote.books.quotations[0]!.id;
    save({ type: "setQuotationStatus", id, status: "sent" });
    save({ type: "setQuotationStatus", id, status: "accepted" });
    const sale = save({ type: "convertQuotation", id });
    const order = save({ type: "saveOrder", order: { ...fields, expectedDate: fields.date } });
    const orderId = order.books.orders[0]!.id;
    save({ type: "confirmOrder", id: orderId });
    const purchase = save({ type: "convertOrder", id: orderId });
    save({ type: "deleteDraft", id: sale.books.invoices[0]!.id });
    save({ type: "deleteDraft", id: purchase.books.invoices[1]!.id });
  },
);

NodeTest.test(
  "a split receipt and reversals merge all affected invoices, payments, notes and postings",
  (t) => {
    const { save } = setup(t);
    const { books } = save({ type: "saveParty", party });
    const fields = documentFields(books.parties[0]!.id);
    const { date, partyId } = fields;
    const invoice = { ...fields, kind: "sale" as const, dueDate: date };
    save({ type: "saveInvoice", invoice, issue: true });
    const issued = save({ type: "saveInvoice", invoice, issue: true });
    const [first, second] = issued.books.invoices;
    const paid = save({
      type: "allocatePayment",
      partyId,
      kind: "sale",
      method: "bank",
      date,
      reference: "TR-1",
      amount: 9000,
      allocations: [
        { invoiceId: first!.id, amount: 3000 },
        { invoiceId: second!.id, amount: 6000 },
      ],
    });
    save({ type: "reversePayment", id: paid.books.payments[0]!.id });
    const credit = save({
      type: "issueNote",
      invoiceId: first!.id,
      date,
      reason: "Return",
      lines: [{ index: 0, quantity: 1 }],
    });
    save({ type: "reverseNote", id: credit.books.notes[0]!.id });
  },
);

NodeTest.test(
  "stale or foreign changes fail and retries return current books without repeating writes",
  (t) => {
    const { ledger, initial, save } = setup(t);
    const { books, request, result } = save({ type: "saveParty", party });
    NodeAssert.throws(() => mergeChanges(books, result), /Refresh/);
    NodeAssert.throws(() => mergeChanges(initial, { ...result, companyId: "other" }), /Refresh/);
    const edit = save({
      type: "saveParty",
      id: books.parties[0]!.id,
      party: { ...party, name: "Updated" },
    });
    NodeAssert.throws(() => mergeChanges(initial, edit.result), /Refresh/);
    NodeAssert.throws(() => ledger.execute({ ...request, requestId: "stale" }, "changes-v1"), {
      status: 409,
    });
    NodeAssert.throws(
      () => ledger.execute({ ...edit.request, requestId: request.requestId }, "changes-v1"),
      { status: 409 },
    );
    NodeAssert.deepEqual(wire(ledger.execute(request, "changes-v1")), edit.books);
    NodeAssert.deepEqual(wire(ledger.read(request.companyId)), edit.books);
  },
);

NodeTest.test("a streamed read stops when a write would mix revisions", (t) => {
  const { ledger, save, initial } = setup(t);
  const pages = ledger.readJson(initial.company!.id);
  const batches = ledger.readJson(initial.company!.id, true);
  NodeAssert.equal(batches.next().done, false);
  NodeAssert.equal(pages.next().done, false);
  const { books } = save({ type: "saveParty", party });
  NodeAssert.throws(() => pages.next(), /changed during loading/);
  NodeAssert.throws(() => batches.next(), /changed during loading/);
  NodeAssert.deepEqual(JSON.parse([...ledger.readJson(initial.company!.id)].join("")), books);
});

NodeTest.test(
  "book batches preserve split UTF-8, frozen logos, document order and exact journal entries",
  async (t) => {
    const { ledger, save, initial } = setup(t);
    const logo =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    save({ type: "saveTemplate", template: { ...defaultTemplate, logo } });
    const contact = save({
      type: "saveParty",
      party: { ...party, name: "कपड़ा दुकान", address: "First line\nSecond line" },
    });
    const fields = documentFields(contact.books.parties[0]!.id);
    for (let i = 0; i < 33; i++) {
      save({
        type: "saveInvoice",
        invoice: { ...fields, kind: "sale", dueDate: fields.date, reference: "बिल " + i },
        issue: true,
      });
    }
    const id = initial.company!.id;
    const lines = [...ledger.readJson(id, true)];
    NodeAssert.equal(lines.filter((line) => line.includes(',"invoices",[')).length, 2);
    const bytes = new TextEncoder().encode(lines.join(""));
    const response = new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 137)
            controller.enqueue(bytes.subarray(i, i + 137));
          controller.close();
        },
      }),
    );
    NodeAssert.deepEqual(await readBookPages(response), wire(ledger.read(id)));
  },
);

NodeTest.test(
  "incomplete, reordered, duplicated or mixed book pages never open partial books",
  async (t) => {
    const { ledger, initial, save } = setup(t);
    save({ type: "saveParty", party });
    const lines = [...ledger.readJson(initial.company!.id, true)];
    const [header, first, second, end] = lines;
    NodeAssert.equal(lines.length, 4);
    for (const parts of [
      [],
      [header],
      [header, first, end],
      [header, second, first, end],
      [header, first, first, end],
      [...lines, end],
      [header, first, second, '[2,"end",99]\n'],
      [header, '[0,"__proto__",[]]\n', second, end],
      [header, first, second],
      [...lines, "garbage"],
    ])
      await NodeAssert.rejects(readBookPages(new Response(parts.join(""))));
    const empty = new Ledger(":memory:");
    try {
      NodeAssert.deepEqual(
        await readBookPages(new Response([...empty.readJson(null, true)].join(""))),
        wire(empty.read(null)),
      );
    } finally {
      empty.close();
    }
  },
);
