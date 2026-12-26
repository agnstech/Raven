import { describe, expect, it } from "vite-plus/test";
import {
  months,
  overdue,
  resolveTopic,
  snapshot,
  total,
  transactions,
  visibleEntries,
} from "./accountingDemo.ts";

describe("sample books", () => {
  it("reconciles the cash chart with settled records and excludes unpaid invoices", () => {
    for (const month of months) {
      const books = snapshot(month);
      let balance = books.opening;
      const expected = books.balances.map((_, index) => {
        const rows = visibleEntries(books, { ...transactions, day: index + 1 });
        expect(rows.every((row) => row.status !== "Overdue")).toBe(true);
        balance += total(rows);
        return balance;
      });
      expect(books.balances).toEqual(expected);
      expect(books.closing).toBe(balance);
      expect(total(visibleEntries(books, overdue))).toBe(total(books.entries) - books.net);
    }
    expect(snapshot("November").closing).toBe(snapshot("December").opening);
  });

  it("restricts a reminder to an unpaid record even when a settled payment is selected", () => {
    const books = snapshot("December");
    expect(resolveTopic("Draft a reminder", books.due[0])).toBe("draft");
    for (const row of books.payments) {
      expect(resolveTopic("Draft a reminder", row)).toBe("explain");
    }
  });
});
