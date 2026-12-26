import type { suggestInvoice } from "./draft";
import { money, type ScreenProps, type Route } from "./books";
export const questions = [
  "Who owes me money?",
  "What do I need to pay?",
  "Show overdue invoices",
  "How much cash came in?",
  "Draft a payment reminder",
];
export interface Reply {
  text: string;
  links: { label: string; route: Route }[];
  reminder?: string;
}
export function draftReply(
  p: ScreenProps,
  draft: Awaited<ReturnType<typeof suggestInvoice>>,
  ai = false,
  quote = false,
): Reply {
  const { customer, item, total } = draft;
  const matches = p.books.parties.filter(
    (x) => x.role !== "supplier" && x.name.toLowerCase() === customer.toLowerCase(),
  );
  const partyId = matches.length === 1 ? matches[0]?.id : undefined;
  const common = { suggestion: { customer, item }, ...(partyId ? { partyId } : {}) };
  const links: Reply["links"] = [
    { label: "Review in invoice editor", route: { page: "compose", kind: "sale", ...common } },
    { label: "Review as quotation", route: { page: "quotations", create: true, ...common } },
  ];
  return {
    text:
      (ai ? "AI suggestion" : quote ? "Quotation suggestion" : "Invoice suggestion") +
      " for " +
      customer +
      " · " +
      item.quantity +
      " × " +
      item.description +
      " at " +
      money(item.rate) +
      " with " +
      item.taxBps / 100 +
      "% GST. Total " +
      money(total) +
      ". " +
      (partyId ? "" : "Select or add the customer in the editor. ") +
      "Nothing has been saved.",
    links: quote ? links.reverse() : links,
  };
}
