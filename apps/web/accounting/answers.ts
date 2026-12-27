import type { AgeingGroup } from "./ageing";
import type { suggestInvoice } from "./draft";
import { displayDate, money, type Books, type ScreenProps, type Route } from "./books";
import { formatPaise } from "./financialStatements";
import { cashData } from "./cashMovement";
export const questions = [
  "Who owes me money?",
  "What do I need to pay?",
  "Show overdue invoices",
  "How much cash came in?",
  "Draft a payment reminder",
];
export interface Reply {
  text: string;
  reportDate?: string;
  links: { label: string; route: Route }[];
  reminder?: string;
}
// Ageing rows rank parties by overdue balance, then list oldest documents first.
export function briefFollowUp(rows: AgeingGroup[], day: string): Reply | undefined {
  const first = rows[0]?.lines[0];
  if (!first || !first.invoice.dueDate || first.invoice.dueDate > day) return undefined;
  const { invoice, balance } = first;
  const sale = invoice.kind === "sale";
  const document = (sale ? "invoice " : "bill ") + invoice.number;
  const due = invoice.dueDate === day ? "due today" : "due " + displayDate(invoice.dueDate);
  return {
    text: `${rows[0]!.party.name} · ${document} · ${money(balance)} outstanding, ${due}.`,
    links: [{ label: invoice.number, route: { page: "invoice", id: invoice.id } }],
  };
}

export function cashContext(books: Books) {
  const { receipts, payments, advances } = cashData(books);
  const customer = advances.sale;
  const supplier = advances.purchase;
  return {
    receipts: formatPaise(receipts),
    payments: formatPaise(payments),
    cashFlowBasis:
      "Cash and bank movements include direct payments, advance funding and refunds, and capital paid in. Advance applications settle documents and are excluded from cash flows, along with opening balances and internal transfers.",
    ...(customer.recorded || supplier.recorded
      ? {
          customerAdvances: {
            received: formatPaise(customer.recorded),
            refundedToCustomers: formatPaise(customer.refunded),
            appliedToInvoices: formatPaise(customer.applied),
            available: formatPaise(customer.available),
          },
          supplierAdvances: {
            paid: formatPaise(supplier.recorded),
            refundedBySuppliers: formatPaise(supplier.refunded),
            appliedToBills: formatPaise(supplier.applied),
            available: formatPaise(supplier.available),
          },
        }
      : {}),
  };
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
