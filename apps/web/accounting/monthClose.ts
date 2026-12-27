import type { Books, Posting } from "./books.ts";
import { gstReport } from "./gst.ts";

export function monthEnd(month: string) {
  const end = new Date(month + "-01T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return end.toISOString().slice(0, 10);
}

export function previousMonth(day: string) {
  const date = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  date.setUTCDate(0);
  return date.toISOString().slice(0, 7);
}

// Equal totals across a period can conceal two unrelated, offsetting errors.
export function journalCheck(lines: Posting[], through: string) {
  const groups = new Map<string, bigint>();
  const seen = new Set<string>();
  let invalid = 0;
  let debit = 0n;
  let credit = 0n;
  for (const p of lines) {
    if (p.date > through) continue;
    if (
      !p.id ||
      seen.has(p.id) ||
      !p.groupId ||
      !Number.isSafeInteger(p.credit) ||
      !Number.isSafeInteger(p.debit) ||
      p.debit < 0 ||
      p.credit < 0 ||
      Boolean(p.debit) === Boolean(p.credit)
    ) {
      invalid++;
      continue;
    }
    seen.add(p.id);
    const key = p.date + "/" + p.groupId;
    const dr = BigInt(p.debit),
      cr = BigInt(p.credit);
    debit += dr;
    credit += cr;
    groups.set(key, (groups.get(key) ?? 0n) + dr - cr);
  }
  let differences = 0;
  for (const delta of groups.values()) if (delta) differences++;
  return { debit, credit, invalid, differences, balanced: !invalid && !differences };
}

type Source = Pick<Books, "postings" | "invoices" | "notes" | "advances">;
export function monthReview(books: Source, month: string) {
  const through = monthEnd(month);
  const journal = journalCheck(books.postings, through);
  const gst = gstReport(books, month);
  const discrepancy =
    [gst.sale, gst.purchase].some((s) => s.subtotal !== s.ledgerBase || s.tax !== s.ledgerTax) ||
    gst.rows.some((r) => r.flags.some((f) => f.check === "Posting"));
  return { through, journal, gst, discrepancy };
}
