import { expect, it } from "vite-plus/test";
import type { Books, Invoice, PaymentSuggestion } from "./books";
import { isPaymentCommand, paymentReply, reviewPayment } from "./paymentDraft";

const today = "2024-03-01";
const receipt = "/receipt ₹1,250.50 for inv-0001 by UPI yesterday";
const suggestion: PaymentSuggestion = {
  amount: 125050,
  method: "bank",
  date: "2024-02-29",
  revision: 7,
};

function fixture() {
  const company = { id: "co" };
  const party = { id: "p", name: "Test Trading" };
  const sale = {
    id: "s",
    number: "INV-0001",
    kind: "sale",
    status: "issued",
    company,
    party,
    partyId: party.id,
    date: "2024-02-01",
    total: 300050,
    credited: 50000,
    paid: 25000,
    reference: "Vendor-123",
  } as Invoice;
  const purchase = { ...sale, id: "b", number: "PUR-0001", kind: "purchase" };
  return {
    company,
    parties: [party],
    revision: 7,
    invoices: [sale, purchase],
    payments: [],
  } as unknown as Books;
}

it("suggests exact paise and net remaining balance without posting", () => {
  const books = fixture();
  const reply = paymentReply(receipt, today, books);
  expect(reply.links.map((link) => link.route)).toEqual([
    { page: "invoice", id: "s", payment: suggestion },
    { page: "invoice", id: "s" },
  ]);
  expect(reply.text).toContain("Test Trading");
  expect(reply.text).toContain("INV-0001");
  expect(reply.text).toContain("1,000");
  expect(reviewPayment(books, "s", suggestion, today)).toBe(books.invoices[0]);
  expect(books).toEqual(fixture());
});

it.each([" today", "", " on 01-03-2024"])("prepares a purchase payment%s", (suffix) => {
  expect(
    paymentReply("/payment 120 for PUR-0001 by cash" + suffix, today, fixture()).links[0]!.route,
  ).toEqual({
    page: "invoice",
    id: "b",
    payment: { amount: 12000, method: "cash", date: today, revision: 7 },
  });
});

it.each([
  "/payment",
  "/receipt120 for INV-0001 by cash",
  " /RECEIPT ???",
  "/payment: malformed",
  ...["0", "-1", "1.001", "1,25", "90071992547409.92", "2250.51"].map((amount) =>
    receipt.replace("1,250.50", amount),
  ),
  ...["Vendor-123", "INV-000", "PUR-0001"].map((number) => receipt.replace("inv-0001", number)),
  ...["31-02-2024", "02-03-2024", "31-01-2024"].map((day) => receipt.replace("yesterday", day)),
  receipt.replace("UPI", "card"),
])("keeps invalid commands local and rejects %s", (command) => {
  expect(isPaymentCommand(command)).toBe(true);
  expect(() => paymentReply(command, today, fixture())).toThrow();
});

it("rejects ambiguous numbers, void documents and locked dates", () => {
  const books = fixture();
  const sale = books.invoices[0]!;
  books.invoices.push({ ...sale, id: "other", number: "inv-0001" });
  expect(() => paymentReply(receipt, today, books)).toThrow(/multiple/i);
  books.invoices.pop();
  sale.status = "void";
  expect(() => reviewPayment(books, sale.id, suggestion, today)).toThrow(/issued/);
  sale.status = "issued";
  books.company!.lockedThrough = suggestion.date;
  expect(() => reviewPayment(books, sale.id, suggestion, today)).toThrow(/locked/);
});

it("rechecks live amounts and rejects stale links even if funds remain", () => {
  const books = fixture();
  const review = (patch: Partial<PaymentSuggestion>) =>
    reviewPayment(books, "s", { ...suggestion, ...patch }, today);
  expect(() => review({ amount: 1.5 })).toThrow();
  expect(() => review({ amount: 225051 })).toThrow(/outstanding/);
  books.invoices[0]!.paid += 100;
  books.revision++;
  expect(() => review({})).toThrow(/changed/);
});

it("warns only for active matching payments on this document", () => {
  const books = fixture();
  const payment = {
    ...suggestion,
    id: "pay",
    invoiceId: "s",
    partyId: "p",
    reference: "",
    reversed: false,
  };
  books.payments.push(payment);
  const reply = () => paymentReply(receipt, today, books).text;
  expect(reply()).toMatch(/duplicate/i);
  payment.reversed = true;
  expect(reply()).not.toMatch(/duplicate/i);
  payment.reversed = false;
  payment.invoiceId = "b";
  expect(reply()).not.toMatch(/duplicate/i);
});
