import { expect, it } from "vite-plus/test";
import { contextFor, promptFor, type Thread, type Turn } from "./conversations";
import { defaultTemplate, emptyDetails, type Books, type Invoice } from "./books";

it("separates returns and advance applications from cash movement within each records scope", () => {
  const company = { ...emptyDetails, id: "c", prefix: "INV", template: defaultTemplate };
  const party = { ...emptyDetails, id: "p", name: "Example", role: "both" as const };
  const date = "2025-01-01";
  const sale: Invoice = {
    id: "sale",
    kind: "sale",
    status: "issued",
    number: "INV-1",
    company,
    party,
    partyId: party.id,
    date,
    dueDate: date,
    reference: "",
    notes: "",
    items: [{ description: "Item", rate: 10000, quantity: 2, taxBps: 1800 }],
    subtotal: 20000,
    tax: 3600,
    total: 23600,
    paid: 11800,
    credited: 11800,
  };
  const note = {
    id: "credit",
    invoiceId: sale.id,
    kind: "credit" as const,
    number: "CN-1",
    date,
    reason: "Private",
    subtotal: 10000,
    tax: 1800,
    total: 11800,
    reversed: false,
    lines: [{ index: 0, quantity: 1, subtotal: 10000, tax: 1800 }],
  };
  const books: Books = {
    company,
    companies: [company],
    parties: [party],
    revision: 1,
    postings: [],
    stockItems: [],
    audit: [],
    vouchers: [],
    reconciliations: [],
    quotations: [],
    orders: [],
    invoices: [
      sale,
      { ...sale, id: "bill", number: "BILL-1", kind: "purchase", paid: 0 },
      { ...sale, id: "draft", number: "", status: "draft", paid: 0, credited: 0 },
      { ...sale, id: "void", status: "void", paid: 0, credited: 0 },
    ],
    notes: [
      note,
      { ...note, id: "old", number: "CN-2", reversed: true },
      { ...note, id: "debit", number: "DN-1", kind: "debit", invoiceId: "bill" },
    ],
    payments: [
      {
        id: "receipt",
        invoiceId: sale.id,
        partyId: party.id,
        date,
        method: "bank",
        amount: sale.paid,
        reference: "",
      },
    ],
  };
  const route = { page: "invoice", id: sale.id } as const;
  expect(JSON.parse(contextFor("open", books, route))).toMatchObject({
    salesIncludingTax: "₹118",
    purchasesIncludingTax: "₹118",
    receivable: "₹0",
    payable: "₹118",
    receipts: "₹118",
    payments: "₹0",
    openCount: 1,
    overduePayable: "₹118",
    earliest20: [{ number: "BILL-1", balance: "₹118", credited: "₹118", paid: "₹0" }],
  });
  const current = contextFor("document", books, route);
  expect(current).not.toContain("Private");
  expect(JSON.parse(current)).toMatchObject({
    paymentStatus: "Settled",
    total: "₹236",
    tax: "₹36",
    netTotal: "₹118",
    netTax: "₹18",
    credited: "₹118",
    paid: "₹118",
    outstanding: "₹0",
  });
  const draft = JSON.parse(contextFor("document", books, { ...route, id: "draft" }));
  expect(draft).toMatchObject({ status: "draft", total: "₹236", outstanding: "₹0" });
  expect(draft).not.toHaveProperty("paymentStatus");

  const funding = { partyId: party.id, date, method: "bank" as const, reference: "Private" };
  const movement = { date, reference: "Private" };
  const withAdvances: Books = {
    ...books,
    invoices: books.invoices.map((i) => (i.id === "bill" ? { ...i, paid: 4000 } : i)),
    payments: [
      { ...funding, id: "receipt", invoiceId: sale.id, amount: 7800 },
      { ...funding, id: "bill-payment", invoiceId: "bill", amount: 1000 },
      { ...funding, id: "reversed-payment", invoiceId: "bill", amount: 500, reversed: true },
    ],
    advances: [
      {
        ...funding,
        id: "customer-advance",
        kind: "sale",
        amount: 10000,
        events: [
          { ...movement, id: "sale-apply", type: "apply", invoiceId: sale.id, amount: 4000 },
          { ...movement, id: "sale-refund", type: "refund", method: "cash", amount: 2000 },
          {
            ...movement,
            id: "undo-apply",
            type: "apply",
            invoiceId: sale.id,
            amount: 500,
            reversed: true,
          },
        ],
      },
      {
        ...funding,
        id: "supplier-advance",
        kind: "purchase",
        amount: 8000,
        events: [
          { ...movement, id: "bill-apply", type: "apply", invoiceId: "bill", amount: 3000 },
          { ...movement, id: "bill-refund", type: "refund", method: "bank", amount: 1000 },
          {
            ...movement,
            id: "undo-refund",
            type: "refund",
            method: "bank",
            amount: 500,
            reversed: true,
          },
        ],
      },
      { ...funding, id: "reversed-advance", kind: "sale", amount: 500, reversed: true, events: [] },
    ],
  };
  const totals = contextFor("totals", withAdvances, route);
  expect(totals).not.toMatch(/Private|Example|INV-1|BILL-1/);
  expect(JSON.parse(totals)).toMatchObject({
    receipts: "₹188",
    payments: "₹110",
    customerAdvances: {
      received: "₹100",
      refundedToCustomers: "₹20",
      appliedToInvoices: "₹40",
      available: "₹40",
    },
    supplierAdvances: {
      paid: "₹80",
      refundedBySuppliers: "₹10",
      appliedToBills: "₹30",
      available: "₹40",
    },
  });
  expect(JSON.parse(contextFor("open", withAdvances, route))).toMatchObject({
    receivable: "₹0",
    payable: "₹78",
    earliest20: [
      {
        number: "BILL-1",
        balance: "₹78",
        paid: "₹40",
        directPayments: "₹10",
        advanceApplied: "₹30",
      },
    ],
  });
  const selected = contextFor("document", withAdvances, route);
  expect(selected).not.toMatch(/Private|BILL-1|supplierAdvances/);
  expect(JSON.parse(selected)).toMatchObject({
    paid: "₹118",
    directPayments: "₹78",
    advanceApplied: "₹40",
    outstanding: "₹0",
  });
  expect(contextFor("none", withAdvances, route)).toBe("");
});

it("limits follow-ups to the same account, revision and invoice, including legacy history", () => {
  const previous: Turn = {
    id: "turn",
    question: "Any outstanding balance?",
    answer: { text: "Allowed", links: [] },
    scope: "document",
    documentId: "invoice-1",
    provider: "account-1",
    via: "Prior model",
    revision: 10,
  };
  const excluded: Partial<Turn>[] = [
    { provider: "account-2" },
    { scope: "open" },
    { revision: 9 },
    { documentId: "invoice-2" },
    { attachment: "private.csv" },
    { error: true },
    { invoiceMode: true },
    {
      answer: {
        text: "Private",
        links: [
          {
            label: "Review",
            route: {
              page: "invoice",
              id: "invoice-1",
              payment: { method: "bank", amount: 1000, date: "2026-01-01", revision: 10 },
            },
          },
        ],
      },
    },
    {
      answer: {
        text: "Private",
        links: [{ label: "Edit", route: { page: "compose", kind: "sale" } }],
      },
    },
  ];
  const legacy = { ...previous, question: "Private" };
  delete legacy.documentId;
  const thread: Thread = {
    id: "thread",
    title: "Invoice",
    choice: { provider: previous.provider, model: "new-model", effort: "" },
    turns: [
      previous,
      legacy,
      ...excluded.map((override) => ({ ...previous, question: "Private", ...override })),
    ],
  };
  const prompt = promptFor(thread, "Now?", 10, "document", "Current", "invoice-1");
  expect(prompt).toContain("Allowed");
  expect(prompt).not.toContain("Private");
  expect(promptFor(thread, "Now?", 10, "document", "")).toBe("Question\nNow?");
});
