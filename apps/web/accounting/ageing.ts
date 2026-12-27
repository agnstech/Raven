import { displayDate, money, type Books, type Invoice, type Party } from "./books";
import { outstanding } from "./financialStatements";

export const bands = ["Not due", "1–30 days", "31–60 days", "61–90 days", "90+ days"] as const;

export type AgeingFilter = "All" | "Overdue" | (typeof bands)[number];

function bandFor(days: number) {
  return days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
}

function totals() {
  return { total: 0, overdue: 0, amounts: bands.map(() => 0) };
}

export interface AgeingGroup extends ReturnType<typeof totals> {
  party: Party;
  lines: { invoice: Invoice; balance: number; days: number }[];
}

export function ageingReport(
  books: Pick<Books, "invoices" | "parties">,
  kind: Invoice["kind"],
  asOf: string,
  search = "",
  filter: AgeingFilter = "All",
) {
  const contacts = new Map(books.parties.map((p) => [p.id, p]));
  const groups = new Map<string, AgeingGroup>();
  const summary = totals();
  const query = search.trim().toLowerCase();
  const now = Date.parse(asOf);
  for (const invoice of books.invoices) {
    if (invoice.kind !== kind || invoice.status !== "issued" || invoice.date > asOf) continue;
    const balance = outstanding(invoice);
    if (balance <= 0) continue;
    const party = contacts.get(invoice.partyId) ?? invoice.party;
    if (
      query &&
      ![party.name, party.taxId, invoice.number, invoice.reference].some((field) =>
        field.toLowerCase().includes(query),
      )
    )
      continue;

    // ISO date-only strings parse at UTC midnight even across daylight-saving changes.
    const days = Math.max(0, (now - Date.parse(invoice.dueDate)) / 86400000);
    const band = bandFor(days);
    if (filter !== "All" && (filter === "Overdue" ? !days : bands[band] !== filter)) continue;
    const group: AgeingGroup = groups.get(party.id) ?? { party, lines: [], ...totals() };
    group.lines.push({ invoice, balance, days });
    groups.set(party.id, group);
    for (const target of [group, summary]) {
      target.total += balance;
      if (days) target.overdue += balance;
      target.amounts[band] = target.amounts[band]! + balance;
    }
  }
  const rows = [...groups.values()].sort(
    (a, b) =>
      b.overdue - a.overdue || b.total - a.total || a.party.name.localeCompare(b.party.name),
  );
  for (const row of rows)
    row.lines.sort((a, b) => a.invoice.dueDate.localeCompare(b.invoice.dueDate));
  return { ...summary, rows, kind, asOf };
}

export function reminder(group: AgeingGroup, company: string, asOf: string, filtered = false) {
  const incoming = group.lines[0]!.invoice.kind === "sale";
  return [
    incoming ? "Hello " + group.party.name + "," : "Payment reminder for " + company,
    "",
    (incoming ? "Our records show " : "We owe " + group.party.name + " ") +
      money(group.total) +
      (filtered ? " outstanding on the selected documents as of " : " outstanding as of ") +
      displayDate(asOf) +
      (filtered ? "." : " on the following invoices."),
    ...group.lines.map(({ invoice, balance, days }) =>
      [
        invoice.number,
        invoice.reference,
        money(balance),
        "due " + displayDate(invoice.dueDate),
        days ? days + (days === 1 ? " day overdue" : " days overdue") : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    "",
    incoming
      ? "Could you confirm the expected payment date? If you’ve already paid, please share the payment reference.\n\nThank you,\n" +
        company
      : "Please check for recent payments before scheduling the outstanding amounts.",
  ].join("\n");
}

function csvRow(cells: string[]) {
  return cells
    .map((value) => {
      const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(value) ? "'" + value : value;
      return '"' + safe.replaceAll('"', '""') + '"';
    })
    .join(",");
}

export function ageingCsv(report: ReturnType<typeof ageingReport>) {
  const result = [
    csvRow([
      "As of",
      report.kind === "sale" ? "Customer" : "Supplier",
      "Invoice",
      "Reference",
      "Issue date",
      "Due date",
      "Days overdue",
      "Ageing",
      "Total (INR)",
      "Paid (INR)",
      report.kind === "sale" ? "Credit notes (INR)" : "Debit notes (INR)",
      "Outstanding (INR)",
    ]),
  ];
  for (const { party, lines } of report.rows) {
    for (const { invoice, days, balance } of lines) {
      result.push(
        csvRow([
          report.asOf,
          party.name,
          invoice.number,
          invoice.reference,
          invoice.date,
          invoice.dueDate,
          String(days),
          bands[bandFor(days)],
          ...[invoice.total, invoice.paid, invoice.credited ?? 0, balance].map((value) =>
            (value / 100).toFixed(2),
          ),
        ]),
      );
    }
  }
  return "\ufeff" + result.join("\r\n");
}
