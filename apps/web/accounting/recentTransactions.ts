import type { Books } from "./books";
import { outstanding } from "./financialStatements";

export const recentFilters = [
  "All",
  "Sales",
  "Purchases",
  "Drafts",
  "Vouchers",
  "Overdue",
] as const;
export type RecentFilter = (typeof recentFilters)[number];
export type RecentTransaction = Books["invoices" | "vouchers" | "notes"][number];

export function orderRecentTransactions(
  invoices: Books["invoices"],
  vouchers: Books["vouchers"],
  notes: Books["notes"],
  audit: Books["audit"],
  preview?: number,
) {
  const revisions = new Map<string, number>();
  for (const event of audit) revisions.set(event.target, event.revision);

  const compare = (a: RecentTransaction, b: RecentTransaction) =>
    b.date.localeCompare(a.date) || (revisions.get(b.id) ?? 0) - (revisions.get(a.id) ?? 0);
  // Preserve reverse insertion order when both date and revision tie.
  const rows = [...invoices, ...vouchers, ...notes].reverse();
  if (!preview) return rows.sort(compare);
  // The collapsed dashboard only needs the newest few transactions.
  const newest: RecentTransaction[] = [];
  for (const row of rows) {
    if (newest.length === preview && compare(row, newest[preview - 1]!) >= 0) continue;
    let index = newest.length;
    while (index && compare(row, newest[index - 1]!) < 0) index--;
    newest.splice(index, 0, row);
    if (newest.length > preview) newest.pop();
  }
  return newest;
}

export function filterRecentTransactions(
  rows: RecentTransaction[],
  filter: RecentFilter,
  month: string,
  asOf: string,
) {
  if (month) {
    return rows.filter(
      (row) => row.kind === "sale" && row.status === "issued" && row.date.startsWith(month),
    );
  }
  switch (filter) {
    case "All":
      return rows;
    case "Sales":
      return rows.filter((row) => row.kind === "sale" || row.kind === "credit");
    case "Purchases":
      return rows.filter((row) => row.kind === "purchase" || row.kind === "debit");
    case "Drafts":
      return rows.filter((row) => "status" in row && row.status === "draft");
    case "Vouchers":
      return rows.filter((row) => "memo" in row);
    case "Overdue":
      return rows.filter(
        (row) =>
          "status" in row && row.status === "issued" && row.dueDate < asOf && !!outstanding(row),
      );
  }
}
