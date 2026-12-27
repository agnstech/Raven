import type { Books, Invoice } from "./books.ts";
import { availableAdvance } from "./advances.ts";

type Price = Pick<Invoice, "date" | "number"> & { rate: number };
type Candidate = { invoice: Invoice; sequence: number; price?: Price };

export function billingHistory(
  books: Pick<Books, "invoices" | "advances">,
  partyId: string,
  kind: Invoice["kind"],
  date: string,
) {
  let exactOutstanding = 0n;
  let advance = 0;
  const prices = new Map<string, Map<string, Candidate>>();
  // Current open balances include all settlements. Only prices use the entry date.
  if (partyId) {
    for (const bill of books.invoices) {
      if (bill.status !== "issued" || bill.partyId !== partyId || bill.kind !== kind) continue;
      exactOutstanding += BigInt(bill.total - bill.paid - (bill.credited ?? 0));
      if (!date || bill.date > date) continue;
      // The ledger keeps a counter per kind across company prefix changes.
      const sequence = bill.issueSequence ?? Number(bill.number.match(/\d+$/)?.[0] ?? 0);
      for (const item of bill.items) {
        if (!item.itemId) continue;
        const units = prices.get(item.itemId) ?? new Map<string, Candidate>();
        const unit = item.unit?.trim() ?? "";
        const last = units.get(unit);
        if (last?.invoice === bill) {
          // Keep the invoice in place so an older price cannot mask conflicting rates.
          if (last.price?.rate !== item.rate) delete last.price;
          continue;
        }
        if (
          last &&
          (last.invoice.date > bill.date ||
            (last.invoice.date === bill.date && last.sequence > sequence))
        )
          continue;
        units.set(unit, {
          invoice: bill,
          sequence,
          price: { date: bill.date, number: bill.number, rate: item.rate },
        });
        prices.set(item.itemId, units);
      }
    }
    for (const entry of books.advances ?? []) {
      if (entry.partyId === partyId && entry.kind === kind) advance += availableAdvance(entry);
    }
  }
  return {
    outstanding: Number(exactOutstanding),
    exactOutstanding,
    advance,
    lastPrice: (id: string, unit: string) => prices.get(id)?.get(unit.trim())?.price,
  };
}
