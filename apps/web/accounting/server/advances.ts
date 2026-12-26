import * as NodeCrypto from "node:crypto";
import {
  availableAdvance,
  type Advance,
  type AdvanceCommand,
  type AdvanceEvent,
} from "../advances.ts";
import type { Invoice, Party, Posting } from "../books.ts";
import { outstanding } from "../financialStatements.ts";
import { Problem } from "./ledger.ts";

interface Context {
  today: string;
  party(id: string): Party;
  invoice(id: string): Invoice;
  advance(id: string): Advance;
  requireUnmatched(groupId: string): void;
  writable(date: string): void;
}

function text(value: string, max = 200, required = false) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    value.includes("\0") ||
    (required && !value.trim())
  )
    throw new Problem(
      required
        ? "Give a reason of up to 500 characters."
        : "Use a reference of up to 200 characters.",
    );
  return value.trim();
}
function method(value: "bank" | "cash") {
  if (value !== "bank" && value !== "cash") throw new Problem("Choose cash or bank.");
  return value;
}

export function advanceChange(c: AdvanceCommand, ctx: Context) {
  const reverse = c.type === "reverseAdvance";
  if (!reverse) {
    if (
      typeof c.date !== "string" ||
      !/^\d{4}-\d\d-\d\d$/.test(c.date) ||
      c.date.startsWith("0000") ||
      !Number.isFinite(Date.parse(c.date)) ||
      new Date(c.date).toISOString().slice(0, 10) !== c.date ||
      c.date > ctx.today
    )
      throw new Problem("Choose a valid date through today.");
    if (!Number.isSafeInteger(c.amount) || c.amount <= 0)
      throw new Problem("Enter a positive advance amount in paise.");
  }
  let advance: Advance;
  let event: AdvanceEvent | undefined;
  if (c.type === "recordAdvance") {
    const party = ctx.party(c.partyId);
    if (
      (c.kind !== "sale" && c.kind !== "purchase") ||
      (party.role !== "both" && party.role !== (c.kind === "sale" ? "customer" : "supplier"))
    )
      throw new Problem("Choose a contact with the right role for this advance.");
    advance = {
      id: NodeCrypto.randomUUID(),
      kind: c.kind,
      partyId: party.id,
      date: c.date,
      method: method(c.method),
      amount: c.amount,
      reference: text(c.reference),
      events: [],
    };
  } else {
    advance = ctx.advance(c.id);
    if (advance.reversed) throw new Problem("This advance has already been reversed.");
    if (reverse) {
      if (c.eventId !== undefined) {
        event = advance.events.find((e) => e.id === c.eventId);
        if (!event || event.reversed) throw new Problem("Select an active application or refund.");
        event.reversed = true;
      } else {
        if (advance.events.some((e) => !e.reversed))
          throw new Problem("Reverse active applications and refunds first.");
        advance.reversed = true;
      }
    } else {
      if (c.date < advance.date) throw new Problem("The date cannot precede the advance.");
      if (c.amount > availableAdvance(advance))
        throw new Problem("Amount exceeds the unused advance.");
      const values = {
        id: NodeCrypto.randomUUID(),
        date: c.date,
        amount: c.amount,
        reference: text(c.reference),
      };
      event =
        c.type === "refundAdvance"
          ? { ...values, type: "refund", method: method(c.method) }
          : { ...values, type: "apply", invoiceId: c.invoiceId };
      advance.events.push(event);
    }
  }
  const { date, amount, reference } = event ?? advance;
  ctx.writable(date);
  const sale = advance.kind === "sale";
  const side = sale ? "Customer" : "Supplier";
  const control = sale ? "Other liabilities" : "Other assets";
  const original = event?.id ?? advance.id;
  const groupId = reverse ? NodeCrypto.randomUUID() : original;
  let invoice: Invoice | undefined;
  let offset: string;
  let label: string;
  if (event?.type === "apply") {
    const doc = ctx.invoice(event.invoiceId);
    if (doc.partyId !== advance.partyId || doc.kind !== advance.kind || doc.status !== "issued")
      throw new Problem("Choose an issued document for this contact and direction.");
    if (date < doc.date) throw new Problem("Application cannot precede the document.");
    if (reverse ? doc.paid < amount : outstanding(doc) < amount)
      throw new Problem("Check the outstanding balance on " + doc.number + ".");
    invoice = { ...doc, paid: doc.paid + (reverse ? -amount : amount) };
    offset = sale ? "Receivables" : "Payables";
    label = "Advance applied to " + doc.number;
  } else {
    offset = (event ?? advance).method === "bank" ? "Bank" : "Cash";
    if (reverse && offset === "Bank") ctx.requireUnmatched(original);
    label = side + " advance" + (event ? " refund" : "");
  }
  const memo = (reverse ? "Reverse · " : "") + label + (reference ? " · " + reference : "");
  const detail = memo + (reverse ? " · " + text(c.reason, 500, true) : "");
  const posting = (account: string, signed: number): Posting => ({
    id: NodeCrypto.randomUUID(),
    groupId,
    advanceId: advance.id,
    ...(event ? { advanceEventId: event.id } : {}),
    ...(reverse ? { reversesAdvanceId: original } : {}),
    invoiceId: invoice?.id ?? "",
    partyId: advance.partyId,
    date,
    memo,
    account,
    debit: Math.max(0, signed),
    credit: Math.max(0, -signed),
  });
  // Funding increases the advance. Applications and cash refunds consume it.
  const direction = (sale ? 1 : -1) * (event ? -1 : 1) * (reverse ? -1 : 1);
  return {
    advance,
    invoice,
    detail,
    postings: [posting(offset, direction * amount), posting(control, -direction * amount)],
  };
}
