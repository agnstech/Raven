import { expect, it } from "vite-plus/test";
import type { Books } from "./books";
import { localAnswer } from "./chatActions";
import { gstChatMonth } from "./gstChat";

const day = "2027-01-01";
it("resolves monthly summaries without interpreting advice or navigation as a check", () => {
  for (const q of ["GST summary", "Show my GST summary for this month", "Check GST this month"])
    expect(gstChatMonth(q, day)).toBe("2027-01");
  expect(gstChatMonth("Please check GST last month?", day)).toBe("2026-12");
  expect(gstChatMonth("Last month's GST summary", "2024-03-31")).toBe("2024-02");
  for (const q of ["Open GST review", "File GST", "GST summary for April", "Check GST and pay"])
    expect(gstChatMonth(q, day)).toBeUndefined();
});

it("reports net signed paise, holds and ledger gaps from local documents without edits", () => {
  const company = { taxId: "", address: "" };
  const invoice = {
    id: "i",
    number: "INV1",
    date: "2026-12-31",
    company,
    party: company,
    status: "issued",
    kind: "sale",
    taxMode: "local",
    subtotal: 39,
    tax: 2,
    total: 41,
    items: [{ description: "Parts", rate: 13, quantity: 3, taxBps: 500 }],
  };
  const books = {
    company,
    postings: [],
    invoices: [invoice, { ...invoice, id: "draft", status: "draft" }],
    notes: [
      {
        id: "n",
        invoiceId: "i",
        number: "CN1",
        kind: "credit",
        date: day,
        subtotal: 13,
        tax: 1,
        total: 14,
        lines: [{ index: 0, quantity: 1, subtotal: 13, tax: 1 }],
      },
    ],
  } as unknown as Books;
  const before = structuredClone(books);
  const last = localAnswer("Check GST last month", books, day)!;
  expect(last.text).toContain("2026-12");
  expect(last.text).toContain("Net sales ₹0.39 · Output GST ₹0.02");
  expect(last.text).toContain("1 held");
  expect(last.text).toContain("HSN / SAC 1");
  expect(last.text).toContain("Ledger differences · sales");
  expect(last.links.map((link) => link.route)).toEqual([
    { page: "gst", month: "2026-12" },
    { page: "gstrmatch", month: "2026-12" },
  ]);
  expect(localAnswer("Check GST this month", books, day)?.text).toContain(
    "Net sales −₹0.13 · Output GST −₹0.01",
  );
  expect(books).toEqual(before);
});
