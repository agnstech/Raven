import { expect, it } from "vite-plus/test";
import type { Books, Invoice, Posting } from "./books";
import { localAnswer } from "./chatActions";
import { cashTimeline } from "./cashTimeline";
import { cashProjection } from "./localReports";

const day = "2026-01-15";
function invoice(id: string, overrides: Partial<Invoice> = {}): Invoice {
  return {
    id,
    number: id,
    date: day,
    dueDate: day,
    partyId: "p",
    party: { name: "Example" },
    kind: "sale",
    status: "issued",
    total: 10000,
    paid: 0,
    ...overrides,
  } as Invoice;
}
function fixture(invoices: Invoice[], postings: Partial<Posting>[] = []) {
  return { invoices, postings } as Books;
}
it("projects exactly 30 dates using open amounts and posted liquid balances", () => {
  const books = fixture(
    [
      invoice("today", { paid: 2000, credited: 1000 }),
      invoice("last", { dueDate: "2026-02-13", kind: "purchase" }),
      invoice("later", { dueDate: "2026-02-14" }),
      invoice("late", { date: "2026-01-01", dueDate: "2026-01-14" }),
      invoice("draft", { status: "draft" }),
      invoice("void", { status: "void" }),
      invoice("future", { date: "2026-01-16", dueDate: "2026-01-16" }),
    ],
    [
      { date: day, account: "Cash", debit: 5000, credit: 0 },
      { date: day, account: "Bank", debit: 2000, credit: 500 },
      { date: "2026-01-16", account: "Bank", debit: 10000, credit: 0 },
    ],
  );
  expect(cashProjection(books, day)).toMatchObject({
    opening: 6500n,
    receipts: 7000n,
    payments: 10000n,
    overdueReceipts: 10000n,
    net: -3000n,
    closing: 3500n,
  });
  const q = "What's my projected cash flow for the next 30 days?";
  expect(localAnswer(q, books, day)).toMatchObject({
    reportDate: day,
    text: expect.stringContaining("Projected balance ₹35"),
  });
  books.invoices[0]!.paid = 9000;
  expect(localAnswer(q, books, day)?.text).toContain("Projected balance −₹35");
});
it("compares posted profit across the year boundary and reverses cost impacts", () => {
  const books = fixture(
    [],
    [
      { date: "2025-12-01", account: "Sales", credit: 5000, debit: 0 },
      { date: day, account: "Sales", credit: 6000, debit: 0 },
      { date: day, account: "Expenses", credit: 0, debit: 3000 },
      { date: "2026-01-16", account: "Sales", credit: 9000, debit: 0 },
    ],
  );
  const answer = localAnswer("Why did profit drop this month?", books, day);
  expect(answer?.text).toContain("Change −₹20");
  expect(answer?.text).toContain("Expenses changed by ₹30 · Profit impact −₹30");
  expect(answer?.links).toContainEqual({
    label: "Sales",
    route: { page: "ledger", account: "Sales" },
  });
});
it("links duplicate candidates and limits collection follow-ups to due open sales", () => {
  const books = fixture([
    invoice("A"),
    invoice("B", { paid: 10000 }),
    invoice("C", { kind: "purchase" }),
    invoice("D", { dueDate: "2026-01-16", total: 2000 }),
  ]);
  const ids = (q: string) =>
    localAnswer(q, books, day)?.links.flatMap((l) =>
      l.route.page === "invoice" ? [l.route.id] : [],
    );
  expect(ids("Check for anomalies")).toEqual(["A", "B"]);
  expect(ids("Who should I follow up with?")).toEqual(["A"]);
});

it("respects the requested number of days overdue when preparing follow-ups", () => {
  const books = fixture([
    invoice("at30", { date: "2025-12-01", dueDate: "2025-12-16" }),
    invoice("at29", { date: "2025-12-01", dueDate: "2025-12-17" }),
  ]);
  const answer = localAnswer("Show invoices 30 days overdue", books, day);
  expect(answer?.text).toContain("at30");
  expect(answer?.text).not.toContain("at29");
  expect(localAnswer("Show invoices over 30 days overdue", books, day)?.links).toHaveLength(1);
});

it("reconciles the chart to posted cash and open documents across both date boundaries", () => {
  const books = fixture(
    [
      invoice("due now", { paid: 9000 }),
      invoice("overdue", { date: "2025-12-30", dueDate: "2026-01-14" }),
      invoice("pay later", { kind: "purchase", dueDate: "2026-02-13" }),
      invoice("outside", { dueDate: "2026-02-14" }),
    ],
    [
      { date: "2025-12-01", account: "Cash", debit: 500, credit: 0 },
      { date: "2025-12-17", account: "Bank", debit: 100, credit: 0 },
      { date: day, account: "Bank", debit: 0, credit: 800 },
      { date: day, account: "Expenses", debit: 800, credit: 0 },
      { date: "2026-01-16", account: "Bank", debit: 200, credit: 0 },
    ],
  );
  const forecast = cashProjection(books, day);
  const { posted, projected } = cashTimeline(books.postings, forecast);
  expect(posted).toHaveLength(30);
  expect(posted[0]).toEqual({ day: "2025-12-17", balance: 600n });
  expect(posted.at(-1)).toEqual({ day, balance: -200n });
  expect(projected).toHaveLength(30);
  expect(projected[0]).toEqual({ day, balance: 800n });
  expect(projected.at(-1)).toEqual({ day: "2026-02-13", balance: forecast.closing });
  expect(forecast.closing).toBe(-9200n);
});
