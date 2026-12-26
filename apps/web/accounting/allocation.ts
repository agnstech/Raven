import type { Books, Command, Invoice } from "./books.ts";
import { outstanding } from "./financialStatements.ts";

export type AllocationCommand = Extract<Command, { type: "allocatePayment" }>;
type Target = Pick<AllocationCommand, "partyId" | "kind">;

function matches(invoice: Invoice, companyId: string, target: Target) {
  return (
    invoice.status === "issued" &&
    invoice.company.id === companyId &&
    invoice.partyId === target.partyId &&
    invoice.kind === target.kind
  );
}

function openBalance(invoice: Invoice) {
  if (
    !Number.isSafeInteger(invoice.total) ||
    !Number.isSafeInteger(invoice.paid) ||
    invoice.paid < 0 ||
    !Number.isSafeInteger(invoice.credited ?? 0) ||
    (invoice.credited ?? 0) < 0
  )
    return 0;
  return outstanding(invoice);
}

export function allocationPlan(
  books: Books,
  input: Pick<AllocationCommand, "partyId" | "kind" | "date" | "amount">,
) {
  const companyId = books.company?.id;
  if (!companyId || !input.partyId) return [];
  let left = Number.isSafeInteger(input.amount) && input.amount > 0 ? input.amount : 0;
  return books.invoices
    .filter((invoice) => matches(invoice, companyId, input) && openBalance(invoice) > 0)
    .sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) ||
        a.date.localeCompare(b.date) ||
        a.number.localeCompare(b.number),
    )
    .map((invoice) => {
      const balance = outstanding(invoice);
      const eligible = invoice.date <= input.date;
      const amount = eligible ? Math.min(left, balance) : 0;
      left -= amount;
      return { invoice, balance, eligible, amount };
    });
}

export function validateAllocation(
  books: Pick<Books, "company" | "parties" | "invoices">,
  command: AllocationCommand,
  today: string,
) {
  const { company } = books;
  const { partyId, kind, date, method, reference, amount, allocations } = command;
  if (!company || !books.parties.some((party) => party.id === partyId))
    throw new Error("Choose a contact in this company.");
  if (kind !== "sale" && kind !== "purchase") throw new Error("Choose sales or purchases.");
  if (method !== "cash" && method !== "bank") throw new Error("Choose bank or cash.");
  if (typeof reference !== "string" || reference.length > 200 || reference.includes("\0"))
    throw new Error("Use a reference of up to 200 characters.");
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Error("Enter a valid payment date.");
  if (date > today) throw new Error("A completed payment cannot be in the future.");
  if (company.lockedThrough && date <= company.lockedThrough)
    throw new Error(`Books are locked through ${company.lockedThrough}. Choose a later date.`);
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new Error("Enter a positive amount with up to two decimal places.");
  if (!Array.isArray(allocations) || !allocations.length)
    throw new Error("Apply the amount to at least one outstanding document.");

  const invoices = new Map(books.invoices.map((invoice) => [invoice.id, invoice]));
  const seen = new Set<string>();
  const rows = [];
  let total = 0;
  for (const line of allocations) {
    if (!line || typeof line.invoiceId !== "string") throw new Error("Choose a valid document.");
    if (seen.has(line.invoiceId)) throw new Error("Use each document only once.");
    seen.add(line.invoiceId);
    const invoice = invoices.get(line.invoiceId);
    if (!invoice || !matches(invoice, company.id, command))
      throw new Error("Choose issued documents for the same company, contact and direction.");
    if (date < invoice.date)
      throw new Error(`Payment precedes the issue date of ${invoice.number}.`);
    if (!Number.isSafeInteger(line.amount) || line.amount <= 0)
      throw new Error(
        `Enter a positive amount with up to two decimal places for ${invoice.number}.`,
      );
    if (line.amount > openBalance(invoice))
      throw new Error(`The allocation exceeds the outstanding balance of ${invoice.number}.`);
    total += line.amount;
    if (!Number.isSafeInteger(total)) throw new Error("The allocated total is too large.");
    rows.push({ invoice, amount: line.amount });
  }
  if (total !== amount)
    throw new Error(
      total > amount
        ? "Reduce the split to match the amount."
        : "Allocate the full amount before review.",
    );
  return rows;
}
