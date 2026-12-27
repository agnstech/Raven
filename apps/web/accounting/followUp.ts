import { availableAdvance } from "./advances";
import { ageingReport } from "./ageing";
import type { Books } from "./books";

export function dailyQueue(
  books: Pick<Books, "parties" | "invoices" | "advances">,
  date: string,
  reviewed: readonly string[],
) {
  const held = new Set(
    (books.advances ?? [])
      .filter((a) => a.kind === "sale" && availableAdvance(a) > 0)
      .map((a) => a.partyId),
  );
  const done = new Set(reviewed);
  const { rows } = ageingReport(books, "sale", date, "", "Overdue");
  return {
    held: rows.filter((row) => held.has(row.party.id)).length,
    pending: rows.filter((row) => !held.has(row.party.id) && !done.has(row.party.id)),
  };
}

export function readReviewed(raw: string | null, date: string): string[] {
  try {
    const value = JSON.parse(raw ?? "null");
    if (
      value?.date === date &&
      Array.isArray(value.ids) &&
      value.ids.every((id: unknown) => typeof id === "string")
    )
      return value.ids;
  } catch {
    // Ignore malformed local preferences.
  }
  return [];
}
