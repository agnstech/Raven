import * as NodeCrypto from "node:crypto";
import { totals, type Invoice } from "../books.ts";
import { previewNote, type Note, type NoteCommand } from "../notes.ts";
import { Problem } from "./ledger.ts";

export function issueNote(
  invoice: Invoice,
  notes: Note[],
  command: Extract<NoteCommand, { type: "issueNote" }>,
): Note {
  let amounts;
  try {
    amounts = previewNote(invoice, notes, command.lines);
  } catch (error) {
    throw new Problem(error instanceof Error ? error.message : "Invalid return.");
  }
  const excess = amounts.total - (invoice.total - invoice.paid - (invoice.credited ?? 0));
  const refund = command.refund;
  let confirmed: Note["refund"];
  if (excess > 0) {
    if (
      !refund ||
      refund.amount !== excess ||
      (refund.method !== "cash" && refund.method !== "bank")
    )
      throw new Problem("The return exceeds the unpaid balance. Confirm the exact refund.");
    const reference = typeof refund.reference === "string" ? refund.reference.trim() : "";
    if (!reference || reference.length > 100 || /[\x00-\x1f]/.test(reference))
      throw new Problem("Enter a refund reference of up to 100 characters.");
    if (
      notes.some(
        (n) => !n.reversed && n.refund?.reference.toUpperCase() === reference.toUpperCase(),
      )
    )
      throw new Problem("Refund reference already used.");
    confirmed = { method: refund.method, amount: excess, reference };
  } else if (refund !== undefined) throw new Problem("No refund is due.");
  const kind = invoice.kind === "sale" ? "credit" : "debit";
  // Notes are never deleted. Reversals keep their numbers in the company sequence.
  const next = notes.filter((note) => note.kind === kind).length + 1;
  return {
    ...amounts,
    ...(confirmed ? { refund: confirmed } : {}),
    id: NodeCrypto.randomUUID(),
    number: (kind === "credit" ? "CN" : "DN") + String(next).padStart(5, "0"),
    invoiceId: invoice.id,
    kind,
    date: command.date,
    reason: command.reason,
    reversed: false,
  };
}

export function reverseNote(invoice: Invoice, notes: Note[], original: Note): Note {
  if (original.reversed) throw new Problem("This note has already been reversed.");
  if (invoice.status !== "issued" || (invoice.credited ?? 0) < original.total)
    throw new Problem("This note cannot be reversed.");

  if (
    notes
      .slice(notes.indexOf(original) + 1)
      .some((n) => n.invoiceId === invoice.id && !n.reversed && n.refund)
  )
    throw new Problem("Reverse the later refund first.");
  // A later note may have absorbed a rounding difference from this one. Its
  // tax is frozen, so every surviving prefix must still reconcile to the line.
  const affected = new Map(original.lines.map(({ index }) => [index, { quantity: 0, tax: 0 }]));
  let tax = 0;
  for (const note of notes) {
    if (note.reversed || note.id === original.id || note.invoiceId !== invoice.id) continue;
    if (invoice.taxMode === "local") {
      const share = Math.floor((tax + note.tax) / 2) - Math.floor(tax / 2);
      if (share !== (note.cgst ?? Math.floor(note.tax / 2)))
        throw new Problem(`Reverse ${note.number} first to preserve local tax rounding.`);
      tax += note.tax;
    }
    for (const line of note.lines) {
      const running = affected.get(line.index);
      if (!running) continue;
      running.quantity += line.quantity;
      running.tax += line.tax;
      const item = invoice.items[line.index]!;
      if (totals([{ ...item, quantity: running.quantity }]).tax !== running.tax)
        throw new Problem(`Reverse ${note.number} first to preserve tax rounding on this line.`);
    }
  }
  return { ...original, reversed: true };
}
