import type { Books } from "./books.ts";

type Movement = { date: string; amount: number; reference: string };
type Funding = Movement & { method: "cash" | "bank" };
export type AdvanceEvent = { id: string; reversed?: boolean } & (
  | (Movement & { type: "apply"; invoiceId: string })
  | (Funding & { type: "refund" })
);
export type Advance = Funding & {
  id: string;
  partyId: string;
  kind: "sale" | "purchase";
  reversed?: boolean;
  events: AdvanceEvent[];
};
export type AdvanceCommand =
  | ({ type: "recordAdvance" } & Omit<Advance, "id" | "reversed" | "events">)
  | ({ type: "applyAdvance"; id: string; invoiceId: string } & Movement)
  | ({ type: "refundAdvance"; id: string } & Funding)
  | { type: "reverseAdvance"; id: string; eventId?: string; reason: string };

export function availableAdvance(advance: Advance) {
  return advance.reversed
    ? 0
    : advance.events.reduce(
        (left, event) => (event.reversed ? left : left - event.amount),
        advance.amount,
      );
}
export function appliedAdvance(books: Pick<Books, "advances">, invoiceId: string) {
  let amount = 0;
  for (const advance of books.advances ?? [])
    if (!advance.reversed)
      for (const event of advance.events)
        if (event.type === "apply" && !event.reversed && event.invoiceId === invoiceId)
          amount += event.amount;
  return amount;
}
