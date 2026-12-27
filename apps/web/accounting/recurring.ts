import type { Invoice } from "./books.ts";
import { paymentDueDate } from "./quotations.ts";

// Keep the original day through short months. A month-end start always stays at month end.
export function nextMonthlyDate(anchorDate: string, afterDate = anchorDate): string {
  const anchor = new Date(anchorDate);
  const end = new Date(afterDate);
  const day = anchor.getUTCDate();
  anchor.setUTCMonth(anchor.getUTCMonth() + 1, 0);
  end.setUTCMonth(end.getUTCMonth() + 2, 0);
  if (!Number.isFinite(day) || !Number.isFinite(end.getTime()) || end.getUTCFullYear() > 9999)
    return "";
  if (day !== anchor.getUTCDate()) end.setUTCDate(Math.min(day, end.getUTCDate()));
  return end.toISOString().slice(0, 10);
}

export function recurringDueDate(source: Pick<Invoice, "date" | "dueDate">, when: string) {
  return paymentDueDate(when, (Date.parse(source.dueDate) - Date.parse(source.date)) / 86400000);
}

export function dueRecurring(invoices: readonly Invoice[], today: string): Invoice[] {
  return invoices.filter(
    (invoice) =>
      invoice.kind === "sale" &&
      invoice.status === "issued" &&
      invoice.recurring !== undefined &&
      invoice.recurring.nextDate <= today,
  );
}
