import { gstCsvLine } from "./gst.ts";
import type { gstWorkpapers } from "./gstWorkpapers.ts";
export const forms = ["GSTR-1", "GSTR-3B"] as const;
export const statuses = [
  "Unknown",
  "In preparation",
  "Ready for review",
  "Filed",
  "Not applicable",
] as const;
export type Filing = {
  period: string;
  form: (typeof forms)[number];
  status: (typeof statuses)[number];
  due: string;
  recorded: string;
};
export function filingKey(company: string, user: string | undefined) {
  return "raven.gst.history." + JSON.stringify([company, user ?? null]);
}
export function validPeriod(period: string) {
  return /^\d{4}-(0[1-9]|1[012]|Q[1-4])$/.test(period);
}
export function readHistory(raw: string | null): Filing[] {
  const data = JSON.parse(raw ?? "[]");
  if (
    !Array.isArray(data) ||
    !data.every(
      (e: Filing) =>
        e &&
        typeof e.period === "string" &&
        validPeriod(e.period) &&
        forms.includes(e.form) &&
        statuses.includes(e.status) &&
        typeof e.recorded === "string" &&
        Number.isFinite(Date.parse(e.recorded)) &&
        typeof e.due === "string" &&
        (!e.due ||
          (/^\d{4}-\d{2}-\d{2}$/.test(e.due) &&
            new Date(e.due).toISOString().slice(0, 10) === e.due)),
    )
  )
    throw Error("Invalid filing history");
  return data;
}
export function deadline(entry: Filing | undefined, today: string) {
  if (!entry?.due) return "Due date unset";
  if (entry.status === "Filed" || entry.status === "Not applicable") return entry.due;
  return entry.due + (entry.due < today ? " · Date passed" : entry.due === today ? " · Today" : "");
}
export function categories(papers: ReturnType<typeof gstWorkpapers>) {
  const groups = [
    "B2B invoices",
    "Registered credit notes",
    "Possible B2C",
    "Other sales for review",
    "Purchase bills",
    "Debit notes",
    "Purchases for review",
  ].map((label) => ({ label, entries: [] as typeof papers.entries, subtotal: 0n, tax: 0n }));
  for (const entry of papers.entries) {
    const { row, reasons } = entry;
    const sale = row.invoice.kind === "sale";
    const index = sale
      ? !row.invoice.party.taxId.trim()
        ? 2
        : reasons.length
          ? 3
          : row.note
            ? 1
            : 0
      : reasons.length
        ? 6
        : row.note
          ? 5
          : 4;
    const group = groups[index]!;
    group.entries.push(
      index === 2
        ? {
            row,
            bucket: entry.bucket,
            reasons: [
              "Confirm unregistered domestic supply. A missing GSTIN alone cannot establish B2C status.",
              ...reasons,
            ],
          }
        : entry,
    );
    group.subtotal += row.subtotal;
    group.tax += row.tax;
  }
  return groups;
}
export function categoryCsv(groups: ReturnType<typeof categories>, month: string) {
  return (
    "\ufeff" +
    [
      gstCsvLine([
        "Posting month",
        "Review category",
        "Document",
        "Number",
        "Date",
        "Party",
        "Pre-tax INR",
        "GST INR",
        "Exceptions",
        "Scope",
      ]),
      ...groups.flatMap((group) =>
        group.entries.map(({ row, reasons }) =>
          gstCsvLine([
            month,
            group.label,
            row.type,
            row.doc.number,
            row.doc.date,
            row.invoice.party.name,
            row.subtotal,
            row.tax,
            reasons.join(" / "),
            "Candidates only. Exports and amendments cannot be identified.",
          ]),
        ),
      ),
    ].join("\r\n")
  );
}
