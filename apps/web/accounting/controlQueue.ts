import { availableAdvance } from "./advances";
import { displayDate, type Books, type Invoice, type Route } from "./books";
import { reviewExpenses } from "./expenseReview";
import { outstanding, formatPaise } from "./financialStatements";
import { mainQuantity, stockBalances } from "./inventory";
import { cashProjection } from "./localReports";
import { openingRegister } from "./migration";
import { remaining } from "./fulfillment";
import { monthReview } from "./monthClose";
import { reviewStatement } from "./reconciliation";
import { dueRecurring } from "./recurring";

export type Task = {
  kind?: Invoice["kind"];
  overdue?: boolean;
  name: string;
  detail: string;
  value: string;
  route: Route;
};
export type Queue = { label: string; rows: Task[] };
const group = (label: string): Queue => ({ label, rows: [] });
const byDue = (a: Invoice, b: Invoice) =>
  a.dueDate.localeCompare(b.dueDate) || outstanding(b) - outstanding(a);
export function controlQueue(
  books: Books,
  day: string,
  india: string,
  closing: string,
  owner: boolean,
) {
  const month = closing || day.slice(0, 7);
  const review = monthReview(books, month);
  const until = closing ? review.through : day;
  const next = new Date(Date.parse(india) + 86400000).toISOString().slice(0, 10);
  const forecast = cashProjection(books, day);
  const collect = group("Collections"),
    pay = group("Supplier payments");
  const gst = group("GST exceptions"),
    stock = group("Stock alerts"),
    transport = group("E-way validity");
  const duplicates = group("Similar bills"),
    costs = group("Expense alerts");
  const funding = group("Unused advances"),
    drafts = group("Saved drafts"),
    recurring = group("Recurring sales");
  const banking = group("Unmatched bank"),
    projected = group("30-day forecast");
  const names = new Map(books.parties.map((p) => [p.id, p.name]));
  const holds = new Set<string>();
  for (const a of books.advances ?? []) {
    const left = availableAdvance(a);
    if (!left || a.date > until) continue;
    holds.add(a.kind + "/" + a.partyId);
    funding.rows.push({
      name: names.get(a.partyId) ?? a.reference,
      detail: displayDate(a.date) + " · " + (a.kind === "sale" ? "Received" : "Paid"),
      value: formatPaise(left),
      route: { page: "advances", id: a.id },
    });
  }
  const seen = new Map<string, Invoice>();
  const flagged = new Set<Invoice>();
  const due: Invoice[] = [];
  for (const d of books.invoices) {
    if (d.date > until || d.status === "void") continue;
    if (d.status === "draft") {
      drafts.rows.push({
        name: d.party.name,
        detail: (d.kind === "sale" ? "Invoice" : "Bill") + " · " + displayDate(d.date),
        value: formatPaise(d.total),
        route: { page: "invoice", id: d.id },
      });
      continue;
    }
    if (d.kind === "purchase") {
      const ref = d.reference.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
      const fy = Number(d.date.slice(0, 4)) - (d.date.slice(5, 7) < "04" ? 1 : 0);
      const key = JSON.stringify([d.partyId, fy, ref || d.date, d.total]);
      const first = seen.get(key);
      if (first && (closing ? first.date.startsWith(month) || d.date.startsWith(month) : true)) {
        flagged.add(first);
        flagged.add(d);
      } else if (!first) seen.set(key, d);
    }
    if (
      !closing &&
      outstanding(d) > 0 &&
      d.dueDate &&
      d.dueDate <= (d.kind === "sale" ? day : forecast.end)
    )
      due.push(d);
  }
  function invoiceTask(d: Invoice): Task {
    const hold = holds.has(d.kind + "/" + d.partyId);
    return {
      name: d.party.name,
      overdue: d.dueDate < day,
      detail: [d.number, "Due " + displayDate(d.dueDate), hold ? "Check unused advance" : ""]
        .filter(Boolean)
        .join(" · "),
      value: formatPaise(outstanding(d)),
      route: { page: "invoice", id: d.id },
    };
  }
  for (const d of due.sort(byDue)) (d.kind === "sale" ? collect : pay).rows.push(invoiceTask(d));
  for (const d of forecast.sources.toSorted(byDue))
    projected.rows.push({
      ...invoiceTask(d),
      kind: d.kind,
      value: (d.kind === "sale" ? "+" : "−") + formatPaise(outstanding(d)),
    });
  for (const d of flagged)
    duplicates.rows.push({
      name: d.party.name,
      detail: [d.number, d.reference, displayDate(d.date)].filter(Boolean).join(" · "),
      value: formatPaise(d.total),
      route: { page: "invoice", id: d.id },
    });
  if (owner && !closing)
    for (const d of openingRegister(books.postings)) {
      if (d.date > day || d.left <= 0 || d.due > (d.kind === "customer" ? day : forecast.end))
        continue;
      (d.kind === "customer" ? collect : pay).rows.push({
        name: names.get(d.partyId) ?? d.reference,
        overdue: !!d.due && d.due < day,
        detail: "Opening due · " + d.reference + " · " + displayDate(d.due),
        value: formatPaise(d.left),
        route: { page: "openings" },
      });
    }
  for (const d of dueRecurring(books.invoices, until))
    recurring.rows.push({
      name: d.party.name,
      detail: "Scheduled " + displayDate(d.recurring!.nextDate),
      value: d.number,
      route: { page: "invoice", id: d.id },
    });
  for (const entry of reviewStatement(books, []).open.toReversed()) {
    if (entry.date <= until)
      banking.rows.push({
        name: entry.memo || "Bank entry",
        detail: displayDate(entry.date),
        value: formatPaise(entry.debit - entry.credit),
        route: { page: "banking", postingId: entry.id },
      });
  }
  for (const r of review.gst.rows)
    if (r.flags.length)
      gst.rows.push({
        name: r.invoice.party.name,
        detail: [r.doc.number, ...new Set(r.flags.map((f) => f.check))].join(" · "),
        value: formatPaise(r.total),
        route: r.note ? { page: "notes", id: r.note.id } : { page: "invoice", id: r.invoice.id },
      });
  for (const f of reviewExpenses(books.vouchers).findings)
    for (const v of f.vouchers) {
      if (v.date > until || !v.date.startsWith(month)) continue;
      costs.rows.push({
        name: v.memo || f.account,
        detail:
          displayDate(v.date) +
          " · " +
          (f.vouchers.length > 1 ? "Similar expenses" : "Above usual spend"),
        value: formatPaise(f.amount),
        route: { page: "vouchers", id: v.id },
      });
    }
  if (!closing) {
    for (const r of books.portalRecords ?? [])
      if (
        !r.inactive &&
        r.kind === "eway" &&
        r.validThrough &&
        r.validThrough >= india &&
        r.validThrough <= next
      ) {
        transport.rows.push({
          name: r.number,
          detail: r.vehicle || "Check shipment status",
          value: r.validThrough === india ? "Ends today" : "Ends tomorrow",
          route: { page: "portal", invoiceId: r.invoiceId },
        });
      }
    for (const balance of stockBalances(books).values()) {
      const { item, onHand } = balance;
      const expired = item.lots?.some((l) => l.expiry && l.expiry <= day);
      if (onHand > item.reorderLevel && mainQuantity(balance) >= 0n && !expired) continue;
      stock.rows.push({
        name: item.name,
        detail:
          item.sku +
          " · " +
          (expired
            ? "Check expiry"
            : mainQuantity(balance) < 0n
              ? "Negative Main balance"
              : "Reorder at " + item.reorderLevel),
        value: onHand + " " + item.unit,
        route: { page: "inventory", id: item.id },
      });
    }
  }
  const pending = group("Unbilled goods");
  const linked = new Map<string, Invoice[]>();
  for (const inv of books.invoices) {
    if (!inv.fulfillment || inv.status !== "issued" || inv.date > until) continue;
    const id = inv.fulfillment.movementId;
    const entries = linked.get(id) ?? [];
    entries.push(inv);
    linked.set(id, entries);
  }
  for (const source of [...books.quotations, ...books.orders]) {
    for (const movement of source.fulfillments ?? []) {
      if (movement.status !== "issued" || movement.date > until) continue;
      const left = remaining(source, linked.get(movement.id) ?? [], movement);
      const lines = left.filter((n) => n > 0).length;
      if (lines)
        pending.rows.push({
          name: movement.party.name,
          detail: movement.number + " · " + displayDate(movement.date),
          value: lines === 1 ? "1 line open" : lines + " lines open",
          route: { page: movement.kind === "sale" ? "quotations" : "orders", id: source.id },
        });
    }
  }
  const groups = closing
    ? [drafts, pending, recurring, banking, gst, duplicates, costs, funding]
    : [
        collect,
        pay,
        transport,
        stock,
        pending,
        banking,
        gst,
        duplicates,
        costs,
        funding,
        drafts,
        recurring,
        projected,
      ];
  return { groups, forecast, review };
}
