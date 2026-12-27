import type { Books } from "./books";
import { availableAdvance } from "./advances";

export function cashData(books: Books) {
  const sales = new Set(books.invoices.filter((x) => x.kind === "sale").map((x) => x.id));
  let receipts = 0n,
    payments = 0n;
  for (const p of books.payments) {
    if (p.reversed) continue;
    if (sales.has(p.invoiceId)) receipts += BigInt(p.amount);
    else payments += BigInt(p.amount);
  }
  for (const v of books.vouchers) {
    if (v.reversed || v.kind === "opening") continue;
    const net = v.lines.reduce(
      (sum, line) =>
        line.account === "Cash" || line.account === "Bank"
          ? sum + BigInt(line.debit) - BigInt(line.credit)
          : sum,
      0n,
    );
    if (net > 0n) receipts += net;
    else payments -= net;
  }
  const advances = {
    sale: { recorded: 0n, refunded: 0n, applied: 0n, available: 0n },
    purchase: { recorded: 0n, refunded: 0n, applied: 0n, available: 0n },
  };
  for (const advance of books.advances ?? []) {
    if (advance.reversed) continue;
    const totals = advances[advance.kind];
    totals.recorded += BigInt(advance.amount);
    totals.available += BigInt(availableAdvance(advance));
    for (const event of advance.events) {
      if (event.reversed) continue;
      if (event.type === "refund") totals.refunded += BigInt(event.amount);
      else totals.applied += BigInt(event.amount);
    }
  }
  const advanceReceipts = advances.sale.recorded + advances.purchase.refunded;
  const advancePayments = advances.purchase.recorded + advances.sale.refunded;
  return {
    receipts: receipts + advanceReceipts,
    payments: payments + advancePayments,
    advanceReceipts,
    advancePayments,
    advances,
  };
}
