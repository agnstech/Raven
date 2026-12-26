import { validateAllocation } from "./allocation";
import type { Reply } from "./answers";
import { displayDate, type Books, type Invoice, type PaymentSuggestion } from "./books";
import { expenseDate, expensePaise, validExpenseDate } from "./expenseDraft";
import { formatPaise, outstanding } from "./financialStatements";

export function isPaymentCommand(text: string): boolean {
  return /^\/(receipt|payment)/i.test(text.trimStart());
}

function documentByNumber(books: Books, number: string) {
  const key = number.toLowerCase();
  const matches = books.invoices.filter((row) => row.number.toLowerCase() === key);
  if (!matches.length)
    throw new Error("No matching document. Use the exact Raven document number.");
  if (matches.length !== 1)
    throw new Error("Multiple documents match that number. Check the books.");
  return matches[0]!;
}

export function reviewPayment(
  books: Books,
  id: string,
  suggestion: PaymentSuggestion,
  today: string,
): Invoice {
  if (!Number.isSafeInteger(suggestion.revision) || suggestion.revision !== books.revision)
    throw new Error("Books have changed. Request a fresh payment suggestion.");
  const invoice = books.invoices.find((row) => row.id === id);
  if (!invoice || invoice.status !== "issued")
    throw new Error("Choose an issued invoice or purchase bill.");
  const { amount, method, date } = suggestion;
  if (!validExpenseDate(date, today))
    throw new Error("Choose a valid payment date no later than today.");
  validateAllocation(
    { company: books.company, parties: books.parties, invoices: [invoice] },
    {
      type: "allocatePayment",
      kind: invoice.kind,
      partyId: invoice.partyId,
      amount,
      method,
      date,
      reference: "",
      allocations: [{ invoiceId: id, amount }],
    },
    today,
  );
  return invoice;
}

export function paymentReply(text: string, today: string, books: Books): Reply {
  const parts =
    /^\/(receipt|payment)\s+(?:₹|inr|rs\.?)?\s*([\d,]+)(\.\d{1,2})?\s+for\s+(\S+)\s+by\s+(cash|upi|bank(?: transfer)?)(?:\s+(?:on\s+)?(\S+))?$/i.exec(
      text.trim(),
    );
  if (!parts)
    throw new Error(
      "Try /receipt ₹1,250.50 for INV-00001 by UPI yesterday or /payment 120 for INV-PUR-00001 by cash today. Use the exact Raven document number.",
    );
  const [, command, whole, fraction = "", number, channel, when = ""] = parts;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})$/.test(whole!))
    throw new Error("Check the placement of commas in the amount.");
  const amount = expensePaise(whole!.replaceAll(",", "") + fraction);
  const date = expenseDate(when.toLowerCase(), today);
  const method = channel!.toLowerCase() === "cash" ? "cash" : "bank";
  const receipt = command!.toLowerCase() === "receipt";
  const invoice = documentByNumber(books, number!);
  if (invoice.kind !== (receipt ? "sale" : "purchase"))
    throw new Error("Use /receipt for sales and /payment for purchases.");
  const payment = { amount, date, method, revision: books.revision } satisfies PaymentSuggestion;
  const id = invoice.id;
  reviewPayment(books, id, payment, today);
  const duplicate = books.payments.some(
    (row) =>
      !row.reversed &&
      row.invoiceId === id &&
      row.amount === amount &&
      row.date === date &&
      row.method === method,
  );
  const label = receipt ? "receipt" : "payment";
  return {
    text: [
      invoice.number + " · " + invoice.party.name,
      "Suggested " +
        label +
        " · " +
        formatPaise(amount) +
        " · " +
        channel!.toUpperCase() +
        " · " +
        displayDate(date),
      "Remaining after posting · " + formatPaise(outstanding(invoice) - amount),
      ...(duplicate
        ? [
            "Possible duplicate. Check the existing " +
              label +
              " with the same date, amount and payment method.",
          ]
        : []),
      "Nothing has been posted.",
    ].join("\n"),
    links: [
      { label: "Review " + label, route: { page: "invoice", id, payment } },
      { label: "View document", route: { page: "invoice", id } },
    ],
  };
}
