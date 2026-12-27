import { gstComponents, money, totals, type Books, type DocumentInput } from "./books.ts";
import { inspectGstin } from "./gstin.ts";
import { isHsnCode } from "./inventory.ts";

export type CaptureLine = {
  hsn?: string;
  unit?: string;
  description: string;
  quantity: string;
  rate: string;
  tax: string;
};
export type Capture = {
  supplier: string;
  supplierGstin?: string;
  reference: string;
  date: string;
  dueDate: string;
  total: string;
  cgst?: string;
  sgst?: string;
  igst?: string;
  items: CaptureLine[];
};

function fields(value: unknown, required: string[], optional: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))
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
  const data = fields(
    value,
    ["supplier", "reference", "date", "dueDate", "total", "items"],
    ["supplierGstin", "cgst", "sgst", "igst"],
  );
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > 50)
    throw new Error("Use 1 to 50 invoice lines.");
  return {
    supplier: text(data.supplier, 160),
    ...(Object.hasOwn(data, "supplierGstin")
      ? { supplierGstin: text(data.supplierGstin, 64) }
      : {}),
    reference: text(data.reference, 200),
    date: date(data.date),
    dueDate: date(data.dueDate),
    total: decimal(data.total),
    ...(Object.hasOwn(data, "cgst") ? { cgst: decimal(data.cgst) } : {}),
    ...(Object.hasOwn(data, "sgst") ? { sgst: decimal(data.sgst) } : {}),
    ...(Object.hasOwn(data, "igst") ? { igst: decimal(data.igst) } : {}),
    items: data.items.map((value: unknown) => {
      const row = fields(value, ["description", "quantity", "rate", "tax"], ["hsn", "unit"]);
      return {
        description: text(row.description, 1000),
        ...(Object.hasOwn(row, "hsn") ? { hsn: text(row.hsn, 64) } : {}),
        ...(Object.hasOwn(row, "unit") ? { unit: text(row.unit, 50) } : {}),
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
      ...(row.hsn ? { hsn: row.hsn } : {}),
      ...(row.unit ? { unit: row.unit } : {}),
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

// Compare only values actually printed. A missing amount and a printed zero are different.
export function checkPrintedGst(bill: Capture, mode: DocumentInput["taxMode"] | "", tax?: number) {
  const amounts = mode && tax !== undefined ? gstComponents(mode, BigInt(tax)) : undefined;
  return (["cgst", "sgst", "igst"] as const).map((field) => {
    const label = field.toUpperCase();
    const value = bill[field]?.trim() ?? "";
    const expected = amounts ? Number(amounts[field]) : undefined;
    let error = "";
    if (value) {
      try {
        const printed = hundredths(value);
        if (expected !== undefined && printed !== expected)
          error = `Printed ${label} differs. Raven calculates ${money(expected)}. Check the amounts and GST treatment.`;
      } catch {
        error = `Enter printed ${label} in rupees with up to two decimal places.`;
      }
    }
    return { field, label, expected, error, supplied: !!value };
  });
}

function standardGstin(raw: string) {
  return inspectGstin(raw).kind === "standard" ? raw.trim().toUpperCase() : "";
}

export function matchCaptureSupplier(parties: Books["parties"], bill: Capture): string {
  const gstin = standardGstin(bill.supplierGstin ?? "");
  if (!gstin) return "";
  const matches = parties.filter(
    (p) => (p.role === "supplier" || p.role === "both") && standardGstin(p.taxId) === gstin,
  );
  return matches.length === 1 ? matches[0]!.id : "";
}

// Require positive printed tax evidence. A zero or absent breakdown cannot tell us
// whether a bill is exempt or zero-rated, or which treatment applies.
export function suggestedBillMode(bill: Capture): NonNullable<DocumentInput["taxMode"]> | "" {
  try {
    const { tax } = captureAmounts(bill.items);
    if (!tax) return "";
    const mode =
      Number(bill.igst) > 0
        ? "interstate"
        : Number(bill.cgst) > 0 && Number(bill.sgst) > 0
          ? "local"
          : "";
    if (!mode || checkPrintedGst(bill, mode, tax).some((row) => row.error)) return "";
    return mode;
  } catch {
    return "";
  }
}

export function checkedCaptureDraft(
  books: Pick<Books, "parties" | "invoices" | "stockItems">,
  bill: Capture,
) {
  const id = matchCaptureSupplier(books.parties, bill);
  const supplier = books.parties.find((p) => p.id === id);
  if (
    !supplier ||
    !bill.supplier.trim() ||
    supplier.name.trim().toLowerCase() !== bill.supplier.trim().toLowerCase()
  )
    throw new Error("Review the supplier name and GSTIN before saving.");
  const mode = suggestedBillMode(bill);
  if (!mode) throw new Error("Check the printed GST breakdown and select the GST treatment.");
  return captureDraft(books, bill, id, mode);
}

export function captureDraft(
  books: Pick<Books, "parties" | "invoices" | "stockItems">,
  capture: Capture,
  partyId: string,
  taxMode: DocumentInput["taxMode"] | "",
  stockIds?: readonly string[],
): DocumentInput {
  const bill = readCapture(capture);
  if (stockIds && stockIds.length !== bill.items.length)
    throw new Error("Check the stock links for each bill line.");
  const supplier = books.parties.find(
    (p) => p.id === partyId && (p.role === "supplier" || p.role === "both"),
  );
  if (!supplier) throw new Error("Select a supplier in this company.");
  if (bill.supplierGstin) {
    const gstin = standardGstin(bill.supplierGstin);
    if (!gstin) throw new Error("Check the printed supplier GSTIN.");
    if (gstin !== standardGstin(supplier.taxId))
      throw new Error("The printed GSTIN does not match the selected supplier.");
  }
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
  const { items, tax, total, difference } = captureAmounts(bill.items, bill.total);
  const reviewed = items.map((item, i) => {
    if (item.hsn && !isHsnCode(item.hsn))
      throw new Error("Enter 4, 6 or 8 HSN/SAC digits on line " + (i + 1) + ".");
    const itemId = stockIds?.[i];
    if (!itemId) return item;
    const stock = books.stockItems.find((entry) => entry.id === itemId);
    if (!stock) throw new Error(`Choose a stock item from this company on line ${i + 1}.`);
    if (item.unit && item.unit.toLowerCase() !== stock.unit.toLowerCase())
      throw new Error(
        `Check the quantity and unit on line ${i + 1}. Use ${stock.unit} or unlink stock.`,
      );
    return { ...item, itemId, unit: stock.unit };
  });
  if (items.some((item) => !item.description))
    throw new Error("Enter a description for every line.");
  if (taxMode === "none" && items.some((item) => item.taxBps))
    throw new Error("Check the GST treatment. Some lines include GST.");
  const issue = checkPrintedGst(bill, taxMode, tax).find((row) => row.error);
  if (issue) throw new Error(issue.error);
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
    items: reviewed,
  };
}
