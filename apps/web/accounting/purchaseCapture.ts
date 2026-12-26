import { money, totals, type Books, type DocumentInput } from "./books.ts";

export type CaptureLine = { description: string; quantity: string; rate: string; tax: string };
export type Capture = {
  supplier: string;
  reference: string;
  date: string;
  dueDate: string;
  total: string;
  items: CaptureLine[];
};

function fields(value: unknown, count: number): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== count
  )
    throw new Error("Incomplete invoice.");
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    throw new Error("Check the invoice text.");
  return value.trim();
}

function date(value: unknown) {
  const iso = text(value, 10);
  if (
    iso &&
    (!/^\d{4}-\d\d-\d\d$/.test(iso) ||
      iso.startsWith("0000") ||
      !Number.isFinite(Date.parse(iso)) ||
      !new Date(iso).toISOString().startsWith(iso))
  )
    throw new Error("Check the dates on the bill.");
  return iso;
}

function decimal(value: unknown) {
  const raw = text(value, 20);
  if (raw && !/^\d+(?:\.\d{1,2})?$/.test(raw))
    throw new Error("Use amounts with up to two decimal places.");
  return raw;
}

// Allow unknown fields to stay blank for review. Never copy provider-supplied IDs or commands.
export function readCapture(value: unknown): Capture {
  const data = fields(value, 6);
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > 50)
    throw new Error("Use 1 to 50 invoice lines.");
  return {
    supplier: text(data.supplier, 160),
    reference: text(data.reference, 200),
    date: date(data.date),
    dueDate: date(data.dueDate),
    total: decimal(data.total),
    items: data.items.map((value: unknown) => {
      const row = fields(value, 4);
      return {
        description: text(row.description, 1000),
        quantity: decimal(row.quantity),
        rate: decimal(row.rate),
        tax: decimal(row.tax),
      };
    }),
  };
}

function hundredths(value: string) {
  const [whole, fraction = ""] = decimal(value).split(".");
  if (!whole) throw new Error("Fill in the missing amounts, including zero GST where applicable.");
  const amount = Number(whole + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount)) throw new Error("Amount is too large.");
  return amount;
}

function financialYear(date: string) {
  return Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);
}

export function captureAmounts(lines: CaptureLine[], printed?: string) {
  const items = lines.map((row, i) => {
    if (!/^\d+(?:\.0{1,2})?$/.test(row.quantity) || !Number(row.quantity))
      throw new Error("Enter a positive whole quantity on line " + (i + 1) + ".");
    return {
      description: row.description.trim(),
      quantity: Number(row.quantity),
      rate: hundredths(row.rate),
      taxBps: hundredths(row.tax),
    };
  });
  const amounts = totals(items);
  let difference: number | undefined;
  if (printed) {
    try {
      difference = amounts.total - hundredths(printed);
    } catch {
      // Keep displaying the item totals while the printed amount is incomplete.
    }
  }
  return { items, ...amounts, difference };
}

export function captureDraft(
  books: Pick<Books, "parties" | "invoices">,
  capture: Capture,
  partyId: string,
  taxMode: DocumentInput["taxMode"] | "",
): DocumentInput {
  const bill = readCapture(capture);
  if (!books.parties.some((p) => p.id === partyId && (p.role === "supplier" || p.role === "both")))
    throw new Error("Select a supplier in this company.");
  if (!bill.reference) throw new Error("Enter the supplier bill number.");
  if (!bill.date || !bill.dueDate || bill.dueDate < bill.date)
    throw new Error("Check both dates. The due date must be on or after the bill date.");
  if (taxMode !== "none" && taxMode !== "local" && taxMode !== "interstate")
    throw new Error("Choose a GST treatment.");
  if (
    books.invoices.some(
      (doc) =>
        doc.kind === "purchase" &&
        doc.status !== "void" &&
        doc.partyId === partyId &&
        financialYear(doc.date) === financialYear(bill.date) &&
        doc.reference.trim().toLowerCase() === bill.reference.toLowerCase(),
    )
  )
    throw new Error(
      "A bill or draft with this number already exists for this supplier this financial year.",
    );
  const { items, total, difference } = captureAmounts(bill.items, bill.total);
  if (items.some((item) => !item.description))
    throw new Error("Enter a description for every line.");
  if (taxMode === "none" && items.some((item) => item.taxBps))
    throw new Error("Check the GST treatment. Some lines include GST.");
  if (!total || difference !== 0)
    throw new Error(
      "Check the printed total and every line. The calculated bill total is " + money(total) + ".",
    );
  return {
    kind: "purchase",
    partyId,
    reference: bill.reference,
    date: bill.date,
    dueDate: bill.dueDate,
    taxMode,
    notes: "",
    items,
  };
}
