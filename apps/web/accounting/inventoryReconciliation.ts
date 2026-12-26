import type { Books, Invoice } from "./books.ts";
import { valueStock } from "./costing.ts";
import { financialStatement } from "./financialStatements.ts";
import { stockBalances } from "./inventory.ts";

type Amount = bigint | null;

function add(a: Amount, b: Amount) {
  return a === null || b === null ? null : a + b;
}

export function inventoryReconciliation(
  books: Books,
  period: { from: string; to: string },
  balances = stockBalances(books),
) {
  const { from, to } = period;
  const includes = (date: string) => date >= from && date <= to;
  const bills = new Map<string, { linked: bigint; unlinked: bigint; posted: bigint }>();
  function bill(id: string) {
    let entry = bills.get(id);
    if (!entry) {
      entry = { linked: 0n, unlinked: 0n, posted: 0n };
      bills.set(id, entry);
    }
    return entry;
  }

  const rows = [];
  let opening: Amount = 0n;
  let purchases = 0n;
  let costOfSales: Amount = 0n;
  let closing: Amount = 0n;
  let difference: Amount = 0n;
  for (const balance of balances.values()) {
    // Replay the full history once. A return can restore a sale from before the period.
    const { movements, row } = valueStock(balance, to);
    let start = row.openingValue;
    let startQty = row.opening;
    let bought = 0n;
    let sold: Amount = 0n;
    let negative = false;
    let missing = false;
    for (const movement of movements) {
      const { document, cost, purchaseValue, onHand, value } = movement;
      if (document.date < from) {
        start = value;
        startQty = onHand;
        continue;
      }
      negative ||= onHand < 0n;
      missing ||= cost === null || value === null;
      if (document.kind === "purchase" || document.kind === "debit") {
        const net = document.kind === "purchase" ? purchaseValue : -purchaseValue;
        bought += net;
        bill(movement.invoice.id).linked += net;
      } else {
        sold = add(sold, cost === null ? null : document.kind === "sale" ? cost : -cost);
      }
    }
    negative ||= startQty < 0n;
    if (negative || missing || start === null) sold = null;
    const gap =
      start === null || sold === null || row.value === null
        ? null
        : start + bought - sold - row.value;
    const issue = negative
      ? "Negative stock"
      : gap === null
        ? row.notes.join(" · ") || "Missing cost"
        : gap !== 0n
          ? "Check supplier return cost"
          : "";
    rows.push({
      item: row.item,
      opening: start,
      purchases: bought,
      costOfSales: sold,
      closing: row.value,
      difference: gap,
      issue,
    });
    opening = add(opening, start);
    purchases += bought;
    costOfSales = add(costOfSales, sold);
    closing = add(closing, row.value);
    difference = add(difference, gap);
  }

  // Count free-text lines independently so a missing posting cannot look like an unlinked cost.
  const invoices = new Map<string, Invoice>();
  for (const invoice of books.invoices) {
    if (invoice.kind !== "purchase" || invoice.status !== "issued") continue;
    invoices.set(invoice.id, invoice);
    if (!includes(invoice.date)) continue;
    for (const line of invoice.items) {
      if (!line.itemId) bill(invoice.id).unlinked += BigInt(line.quantity) * BigInt(line.rate);
    }
  }
  for (const note of books.notes ?? []) {
    if (note.kind !== "debit" || note.reversed || !includes(note.date)) continue;
    const invoice = invoices.get(note.invoiceId);
    if (!invoice || note.date < invoice.date) continue;
    for (const line of note.lines) {
      const source = invoice.items[line.index];
      if (source && !source.itemId) bill(invoice.id).unlinked -= BigInt(line.subtotal);
    }
  }
  for (const line of books.postings) {
    if (line.account === "Purchases" && includes(line.date))
      bill(line.invoiceId).posted += BigInt(line.debit) - BigInt(line.credit);
  }
  let posted = 0n;
  let unlinked = 0n;
  const details = [];
  for (const [id, entry] of bills) {
    posted += entry.posted;
    unlinked += entry.unlinked;
    const gap = entry.posted - entry.linked - entry.unlinked;
    if (gap || entry.unlinked)
      details.push({ id, invoice: invoices.get(id), ...entry, difference: gap });
  }
  const purchaseDifference = posted - unlinked - purchases;
  const issues = rows.filter((row) => row.issue).length;
  const mismatches = details.filter((entry) => entry.difference !== 0n).length;
  const profit =
    financialStatement(books.postings, period, "Profit & loss").summary?.movement ?? 0n;
  const adjustment = issues || mismatches || costOfSales === null ? null : purchases - costOfSales;
  return {
    rows,
    opening,
    purchases,
    costOfSales,
    closing,
    difference,
    issues,
    details,
    posted,
    unlinked,
    purchaseDifference,
    mismatches,
    profit,
    adjustment,
    estimatedProfit: add(profit, adjustment),
  };
}
