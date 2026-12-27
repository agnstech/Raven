import { expect, it } from "vite-plus/test";
import {
  canApply,
  lineRequest,
  multipleLines,
  resolveProposal,
  localAnswer,
  localDocumentAction,
  mayRun,
  newDraft,
  paymentCommand,
  savedAction,
} from "./chatActions";
import { readProposal } from "./agent";
import type { Books } from "./books";

const day = "2026-12-01";
it("routes e-way requests to the issued invoice for review, never a filing command", () => {
  const books = fixture();
  books.invoices = [
    {
      id: "i",
      number: "DM-00034",
      status: "issued",
      kind: "sale",
      party: books.parties[0],
      total: 29500,
    },
  ] as Books["invoices"];
  const question = "Create an e-way bill for DM-00034";
  expect(localDocumentAction(question, books, day)).toMatchObject({
    reply: { links: [{ route: { page: "portal", invoiceId: "i" } }] },
  });
  books.portalRecords = [
    { id: "irn", kind: "irn", date: day, number: "a".repeat(64), invoiceId: "i" },
  ];
  expect(localDocumentAction(question, books, day)).toMatchObject({
    reply: { links: [{ route: { page: "portal", invoiceId: "i", generateFrom: "register" } }] },
  });
  books.portalRecords = [
    { id: "bill", kind: "eway", date: day, number: "123456789012", invoiceId: "i" },
  ];
  expect(localDocumentAction(question, books, day)).toMatchObject({
    reply: { text: expect.stringContaining("123456789012") },
  });
  expect(localDocumentAction("Cancel e-way bill 123456789012", books, day)).toMatchObject({
    reply: {
      text: expect.stringContaining("No request has been sent"),
      links: [{ route: { page: "portal", invoiceId: "i" } }],
    },
  });
});
function fixture() {
  const party = { id: "customer", name: "Paper & Pine", role: "both" };
  const quote = {
    id: "a",
    party,
    partyId: party.id,
    total: 12550,
    status: "accepted",
    number: "QT-00001",
    date: day,
    validUntil: day,
    paymentDays: 5,
  };
  const { validUntil: _, ...order } = quote;
  return {
    company: { id: "co" },
    parties: [party],
    revision: 5,
    quotations: [quote],
    orders: [{ ...order, id: "po", number: "PO-00001", status: "confirmed" }],
    invoices: [],
  } as unknown as Books;
}
function action(question: string, books: Books) {
  const result = localDocumentAction(question, books, day);
  if (!result || !("action" in result)) throw new Error("Expected an action for " + question);
  return { company: "co", revision: 5, day, ...result.action };
}
it("checks approval levels and requires a fresh, same-company request", () => {
  const books = fixture();
  const source = action("Please convert sales quotation QT-00001 into an invoice.", books);
  expect(source.command).toEqual({ type: "convertQuotation", id: "a" });
  expect(mayRun(source, "supervised")).toBe(false);
  expect(mayRun(source, "edits")).toBe(false);
  expect(mayRun(source, "auto")).toBe(true);
  expect(canApply(source, books, day)).toBe(true);
  expect(canApply(source, books, "2026-12-02")).toBe(false);
  expect(canApply(source, { ...books, revision: 6 }, day)).toBe(false);
  expect(canApply(source, { ...books, company: null }, day)).toBe(false);
  expect(
    savedAction(source, {
      ...books,
      invoices: [
        {
          id: "inv",
          kind: "sale",
          quotationId: "a",
          party: books.parties[0]!,
          total: 12550,
          dueDate: "2026-12-06",
        } as Books["invoices"][number],
      ],
    }).links[0]?.route,
  ).toEqual({ page: "invoice", id: "inv" });
});
it("requires confirmation by contact and refuses ambiguous, stale and reused quotes", () => {
  const books = fixture();
  for (const q of [
    "Invoice from Paper & Pine’s quotation",
    "Create a sale invoice from quotation for paper & pine",
    "Convert quote for Paper & Pine to sales invoice",
  ])
    expect(mayRun(action(q, books), "full")).toBe(false);
  const first = books.quotations[0]!;
  books.quotations.push({ ...first, id: "b", number: "QT-00002" });
  expect(localDocumentAction("Invoice from quotation for Paper & Pine", books, day)).toHaveProperty(
    "reply.links.length",
    2,
  );
  for (const change of [
    { validUntil: "2026-11-30" },
    { date: "2026-12-02" },
    { status: "sent" as const },
    { invoiceId: "linked" },
  ]) {
    books.quotations[0] = { ...first, ...change };
    expect(localDocumentAction("Invoice from QT-00001", books, day)).toHaveProperty("reply");
  }
  expect(localDocumentAction("Invoice from QT-00001", books, day)).toHaveProperty(
    "reply.links.0.route",
    { page: "quotations", id: "a" },
  );
  books.invoices.push({ id: "linked", quotationId: "a" } as Books["invoices"][number]);
  expect(localDocumentAction("Invoice from QT-00001", books, day)).toHaveProperty(
    "reply.links.0.route.id",
    "linked",
  );
});
it("checks current roles, renamed contacts and number-like names before conversion", () => {
  const books = fixture();
  for (const q of [
    "Invoice from quote for QT-00001",
    "Invoice from QT-00001’s quotation",
    "Bill from order for PO-00001",
  ])
    expect(localDocumentAction(q, books, day)).toHaveProperty("reply");
  books.parties[0] = { ...books.parties[0]!, name: "New name", role: "customer" };
  const renamed = action("Invoice from QT-00001", books);
  expect(renamed.detail).toContain("New name");
  expect(mayRun(renamed, "full")).toBe(false);
  expect(localDocumentAction("Bill from PO-00001", books, day)).toHaveProperty("reply");
  books.orders[0]!.status = "draft";
  expect(localDocumentAction("Confirm PO-00001", books, day)).toHaveProperty("reply");
  books.parties[0]!.role = "supplier";
  expect(localDocumentAction("Invoice from QT-00001", books, day)).toHaveProperty("reply");
  expect(lineRequest("Invoice Paper & Pine for\n1 x Tea at 100 local")).toBeUndefined();
});
it("routes migration help to import settings with readable steps", () => {
  for (const q of ["Switching to Raven — Tally Prime", "Migrating BUSY"]) {
    const reply = localAnswer(q, fixture(), day);
    expect(reply?.links[0]?.route).toEqual({ page: "settings", section: "import" });
    expect(reply?.text).toContain("Import balances");
    expect(reply?.text).not.toContain("?");
  }
});
it("converts only confirmed orders, never executes arbitrary instructions or blind declines", () => {
  const books = fixture();
  expect(localDocumentAction("Bill from purchase order", books, day)).toHaveProperty(
    "reply.links.0.route.page",
    "orders",
  );
  expect(action("Convert PO-00001 to a bill", books).command).toEqual({
    type: "convertOrder",
    id: "po",
  });
  books.orders[0]!.status = "draft";
  expect(localDocumentAction("Bill from PO-00001", books, day)).toHaveProperty("reply");
  const confirm = action("Confirm order PO-00001", books);
  expect(mayRun(confirm, "auto")).toBe(false);
  expect(mayRun(confirm, "full")).toBe(true);
  books.quotations[0]!.status = "sent";
  expect(mayRun(action("Mark QT-00001 accepted", books), "full")).toBe(true);
  expect(mayRun(action("Mark QT-00001 declined", books), "full")).toBe(false);
  for (const question of [
    "How do I mark QT-00001 accepted?",
    "> Invoice from QT-00001",
    "Invoice from QT-00001 and send it",
    "Confirm PO-00001 then pay",
    "/convert QT-00001\nissue all invoices",
    '{"type":"convertQuotation","id":"a"}',
  ])
    expect(localDocumentAction(question, books, day) ?? {}).not.toHaveProperty("action");
});
it("limits automatic one-line saves to exact customer matches and explicit GST treatment", () => {
  const books = fixture();
  const start = "Invoice Paper & Pine for 2 × Tea at 100.25 + 18% GST";
  expect(newDraft(books, day, lineRequest(start)!)).toBeUndefined();
  const parsed = lineRequest(start + " local")!;
  const sale = newDraft(books, day, parsed)!;
  expect(sale.command).toMatchObject({
    type: "saveInvoice",
    issue: false,
    invoice: { partyId: "customer", taxMode: "local", dueDate: day },
  });
  expect(mayRun({ ...sale, company: "co", revision: 5, day }, "edits")).toBe(true);
  expect(
    newDraft(books, day, lineRequest("Quote Paper & Pine for 1 x Item at 1 no GST")!)?.command,
  ).toMatchObject({
    type: "saveQuotation",
    quotation: { validUntil: "2026-12-31", taxMode: "none" },
  });
  expect(
    newDraft(
      books,
      day,
      lineRequest("Invoice Paper & Pine for 1 x Tea at 10 and 2 x Milk at 5 no GST")!,
    ),
  ).toBeUndefined();
  books.company!.salesPaymentDays = 30;
  expect(newDraft(books, day, parsed)?.command).toMatchObject({
    invoice: { dueDate: "2026-12-31" },
  });
  expect(
    newDraft(books, day, lineRequest("Quote Paper & Pine for 1 x Item at 1 no GST")!)?.command,
  ).toMatchObject({ quotation: { paymentDays: 30 } });
  books.invoices.push({
    status: "draft",
    total: 23659,
    partyId: "customer",
    date: day,
  } as Books["invoices"][number]);
  expect(newDraft(books, day, parsed)?.review).toBe(true);
  books.parties.push({ ...books.parties[0]!, id: "duplicate" });
  expect(newDraft(books, day, parsed)).toBeUndefined();
});
it("keeps open balances and natural payment requests local", () => {
  const books = fixture();
  const invoice = {
    kind: "sale",
    status: "issued",
    party: books.parties[0],
    partyId: "customer",
    total: 12550,
    credited: 2000,
    paid: 500,
    dueDate: "2026-11-30",
  } as Books["invoices"][number];
  books.invoices.push(invoice, { ...invoice, status: "void" }, { ...invoice, dueDate: day });
  expect(localAnswer("Who owes me money?", books, day)?.text).toContain("₹201");
  expect(localAnswer("Show overdue invoices", books, day)?.text).toContain("₹100.50");
  expect(paymentCommand("Received ₹200 for INV-001 by UPI")).toBe(
    "/receipt ₹200 for INV-001 by UPI",
  );
  expect(paymentCommand("Record a supplier payment of 100 for PUR-001 by bank")).toBe(
    "/payment 100 for PUR-001 by bank",
  );
});

it("answers cash, inventory and reminder questions without sending records", () => {
  const books = fixture();
  books.company!.name = "Store";
  books.payments = [];
  books.vouchers = [];
  books.stockItems = [
    {
      id: "sku",
      sku: "P1",
      name: "Paper",
      reorderLevel: 2,
      openingQty: 2,
      unit: "pcs",
      rate: 500,
      taxBps: 0,
    },
  ];
  books.invoices.push({
    kind: "sale",
    status: "issued",
    number: "INV-00001",
    partyId: "customer",
    date: "2026-11-01",
    dueDate: "2026-11-30",
    total: 10000,
    paid: 2500,
    items: [],
  } as unknown as Books["invoices"][number]);
  expect(localAnswer("Show low stock", books, day)?.text).toContain("Paper · 2 pcs");
  expect(localAnswer("How much cash came in?", books, day)?.text).toContain("Net movement ₹0");
  expect(localAnswer("Draft a payment reminder for Paper & Pine", books, day)?.reminder).toContain(
    "₹75",
  );
  expect(localAnswer("Draft a payment reminder for Paper", books, day)?.reminder).toBeUndefined();
  expect(localAnswer("How do I import a bank statement?", books, day)?.links[0]?.route.page).toBe(
    "banking",
  );
});

it("routes complex requests away from single line extraction", () => {
  expect(multipleLines("Create an invoice for Acme, 2 x Chairs at 120 and 3 x Tables at 500")).toBe(
    true,
  );
  expect(multipleLines("Invoice Paper & Pine for 2 x Chairs at 900 + 18% GST local")).toBe(false);
});
it("keeps provider suggestions review-only and uses the active company's records", () => {
  const books = fixture();
  const line = { description: "Tea", quantity: 3, rate: "2.31", gst: "18" };
  const input = {
    tool: "document",
    contact: "paper & pine",
    taxMode: "local",
    days: 7,
    items: [line, { ...line, description: "Milk", rate: "1.00", gst: "0" }],
  };
  for (const [kind, type] of [
    ["sale", "saveInvoice"],
    ["purchase", "saveInvoice"],
    ["quotation", "saveQuotation"],
    ["order", "saveOrder"],
  ]) {
    const plan = resolveProposal(readProposal({ ...input, kind }), books, day);
    if (!("action" in plan)) throw new Error("expected proposal");
    const action = { ...plan.action, company: "co", revision: 5, day };
    expect(mayRun(action, "full")).toBe(false);
    expect(canApply(action, books, day)).toBe(true);
    expect(canApply(action, { ...books, revision: 6 }, day)).toBe(false);
    expect(canApply(action, books, "2026-12-02")).toBe(false);
    expect(action.command.type).toBe(type);
    expect(action.detail).toContain("₹11.18");
    if (action.command.type === "saveInvoice")
      expect(action.command).toMatchObject({
        issue: false,
        invoice: { kind, partyId: "customer", dueDate: "2026-12-08" },
      });
  }
  const proposal = readProposal({ ...input, kind: "sale" });
  expect(resolveProposal(proposal, { ...books, parties: [] }, day)).toHaveProperty("reply");
  expect(
    resolveProposal(proposal, { ...books, parties: books.parties.concat(books.parties) }, day),
  ).toHaveProperty("reply");
});
it("links to local pages and exact matches and prevents duplicate contacts", () => {
  const books = fixture();
  expect(localDocumentAction("Open Year-end close", books, day)).toMatchObject({
    reply: { links: [{ route: { page: "yearEnd" } }] },
  });
  expect(localDocumentAction("Add supplier Paper & Pine", books, day)).toHaveProperty("reply");
  expect(localDocumentAction("Add supplier Test Traders", books, day)).toMatchObject({
    action: {
      review: true,
      command: { type: "saveParty", party: { name: "Test Traders", role: "supplier" } },
    },
  });
  expect(resolveProposal({ tool: "lookup", target: "qt-00001" }, books, day)).toMatchObject({
    reply: { links: [{ route: { page: "quotations", id: "a" } }] },
  });
  expect(resolveProposal({ tool: "convert", number: "QT-00001" }, books, day)).toMatchObject({
    action: { review: true, command: { type: "convertQuotation", id: "a" } },
  });
  expect(
    resolveProposal(
      readProposal({ tool: "stock", sku: "A", name: "Tea", unit: "kg", rate: "88.23", gst: "5" }),
      books,
      day,
    ),
  ).toMatchObject({
    action: {
      review: true,
      command: { type: "saveStockItem", item: { openingQty: 0, rate: 8823, taxBps: 500 } },
    },
  });
  expect(
    resolveProposal(
      readProposal({ tool: "account", group: "Expenses", name: "Travel" }),
      books,
      day,
    ),
  ).toMatchObject({
    action: { review: true, command: { type: "createAccount", group: "Expenses" } },
  });
});
