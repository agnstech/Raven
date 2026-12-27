import { totals, type Invoice } from "./books.ts";

export interface NoteLineInput {
  index: number; // Zero-based position in the frozen invoice items.
  quantity: number;
}

export interface Refund {
  method: "cash" | "bank";
  amount: number;
  reference: string;
}

export interface Note {
  refund?: Refund;
  id: string;
  invoiceId: string;
  number: string;
  date: string;
  reason: string;
  kind: "credit" | "debit";
  reversed: boolean;
  subtotal: number;
  tax: number;
  cgst?: number; // Frozen share of local tax, including carry from prior returns.
  total: number;
  lines: (NoteLineInput & { subtotal: number; tax: number })[];
}

export type NoteCommand =
  | {
      type: "issueNote";
      refund?: Refund;
      invoiceId: string;
      date: string;
      reason: string;
      lines: NoteLineInput[];
    }
  | { type: "reverseNote"; id: string };

// Rounding is carried forward in posting order. A later entry must not become
// locked before an earlier one that needs it reversed first.
export function earliestNoteDate(invoice: Invoice, notes: readonly Note[]) {
  let earliest = invoice.date;
  for (const note of notes) {
    if (note.invoiceId === invoice.id && !note.reversed && note.date > earliest)
      earliest = note.date;
  }
  return earliest;
}

export function remainingQuantities(invoice: Invoice, notes: readonly Note[]) {
  const remaining = invoice.items.map((item) => item.quantity);
  for (const note of notes) {
    if (note.reversed || note.invoiceId !== invoice.id) continue;
    for (const { index, quantity } of note.lines) remaining[index] = remaining[index]! - quantity;
  }
  return remaining;
}

export function previewNote(
  invoice: Invoice,
  notes: readonly Note[],
  input: readonly NoteLineInput[],
) {
  if (invoice.status !== "issued") throw new Error("Choose an issued document.");
  if (!Array.isArray(input) || !input.length || input.length > invoice.items.length)
    throw new Error("Choose at least one return line and use each line only once.");

  const remaining = remainingQuantities(invoice, notes);
  const seen = new Set<number>();
  const lines: Note["lines"] = [];
  let subtotal = 0;
  let tax = 0;
  for (const line of input) {
    if (!line || !Number.isSafeInteger(line.index) || !invoice.items[line.index])
      throw new Error("Choose a line from the original document.");
    const { index, quantity } = line;
    if (seen.has(index)) throw new Error("Use each return line only once.");
    seen.add(index);
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > remaining[index]!)
      throw new Error("Enter a positive whole quantity within the remaining units.");

    const item = invoice.items[index]!;
    const prior = item.quantity - remaining[index]!;
    // Rounding each return separately could credit more tax than the original line.
    const before = prior ? totals([{ ...item, quantity: prior }]).tax : 0;
    const lineTax = totals([{ ...item, quantity: prior + quantity }]).tax - before;
    const value = item.rate * quantity;
    lines.push({ index, quantity, subtotal: value, tax: lineTax });
    subtotal += value;
    tax += lineTax;
  }
  const total = subtotal + tax;
  if (!Number.isSafeInteger(total) || total <= 0)
    throw new Error("The return must have a positive total.");
  if (total > invoice.total - (invoice.credited ?? 0))
    throw new Error("The return exceeds the remaining document value.");
  if (invoice.taxMode === "local") {
    // The two components together must unwind the original split even when
    // several separate returns each have an odd number of paise in tax.
    const priorTax = notes.reduce(
      (sum, n) => (!n.reversed && n.invoiceId === invoice.id ? sum + n.tax : sum),
      0,
    );
    const cgst = Math.floor((priorTax + tax) / 2) - Math.floor(priorTax / 2);
    return { lines, subtotal, tax, total, cgst };
  }
  return { lines, subtotal, tax, total };
}
