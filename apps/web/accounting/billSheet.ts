import { normalizePastedNumber } from "./billingLines.ts";
import { decimal, isHsnCode } from "./inventory.ts";
import { readCapture, type Capture, type CaptureLine } from "./purchaseCapture.ts";

const lineColumns = {
  description: ["Description", "Item description", "Item", "Particulars"],
  quantity: ["Qty", "Quantity"],
  rate: ["Rate", "Unit rate", "Unit price", "Rate INR", "Rate (₹)"],
  tax: ["GST %", "GST", "GST rate", "Tax %", "Tax rate"],
  unit: ["Unit", "UOM", "Unit of measure"],
  hsn: ["HSN/SAC", "HSN", "SAC", "HSN code", "SAC code"],
};
const billColumns = {
  supplier: ["Supplier", "Supplier name", "Vendor", "Vendor name"],
  supplierGstin: ["Supplier GSTIN", "Vendor GSTIN", "GSTIN"],
  reference: ["Bill number", "Bill no", "Invoice number", "Invoice no", "Invoice #", "Bill #"],
  date: ["Bill date", "Invoice date"],
  dueDate: ["Due date", "Payment due date"],
  total: ["Bill total", "Invoice total", "Grand total", "Printed total"],
  cgst: ["Bill CGST", "Total CGST", "CGST total"],
  sgst: ["Bill SGST", "Total SGST", "SGST total"],
  igst: ["Bill IGST", "Total IGST", "IGST total"],
};
const columns = { ...lineColumns, ...billColumns };
type BillField = keyof typeof billColumns;
type Column = keyof typeof columns;

export const billSheetHeaders: string[] = Object.values(columns).map(([header]) => header!);

function headerName(value: string) {
  // A percentage heading cannot supply a bill-level amount.
  if (value.includes("%") && /[csi]gst/i.test(value)) return "";
  return value
    .toLowerCase()
    .replaceAll("#", "number")
    .replace(/[\s./_():%-]/g, "");
}

const fieldsByHeader = new Map(
  (Object.keys(columns) as Column[]).flatMap((field) =>
    columns[field].map((label) => [headerName(label), field] as const),
  ),
);
const requiredColumns: Column[] = ["description", "quantity", "rate"];
const billFields = Object.keys(billColumns) as BillField[];
const blankLine: CaptureLine = { description: "", quantity: "", rate: "", tax: "" };
const maxLines = 50;

function rowError(index: number, message: string): never {
  throw new Error(`Row ${index + 1}: ${message}`);
}

function checkCaptureRow(capture: Capture, item: CaptureLine, index: number) {
  try {
    readCapture({ ...capture, items: [item] });
  } catch (error) {
    rowError(index, error instanceof Error ? error.message : "Check the bill values.");
  }
}

function sheetNumber(value: string, column: "quantity" | "rate" | "tax") {
  return normalizePastedNumber(value, column).replace(/^\./, "0.");
}

function sheetHundredths(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value) ? decimal(value) : NaN;
}

function setBillField(capture: Capture, field: BillField, value: string, index: number) {
  if (!value) return;
  const amount = field === "total" || field === "cgst" || field === "sgst" || field === "igst";
  const incoming = amount ? sheetNumber(value, "rate") : value;
  if (amount && !Number.isSafeInteger(sheetHundredths(incoming)))
    rowError(index, `enter a non-negative ${billColumns[field][0]} with up to two decimal places.`);
  const existing = capture[field];
  if (existing && existing !== incoming && (!amount || decimal(existing) !== decimal(incoming)))
    rowError(index, `conflicting ${billColumns[field][0]} values. Import one bill at a time.`);
  if (!existing) capture[field] = incoming;
}

// Automatic entry must account for every populated column. The manual reviewer
// can inspect extra fields (currency, document type, discounts) beside the draft.
export function captureFromSheet(rows: string[][], strict = false): Capture {
  const capture: Capture = {
    supplier: "",
    supplierGstin: "",
    reference: "",
    date: "",
    dueDate: "",
    total: "",
    items: [],
  };
  const positions = new Map<Column, number>();
  let headerRow = -1;
  for (const [index, row] of rows.entries()) {
    const cells = row.map((cell) => cell.trim());
    if (!cells.some(Boolean)) continue;
    const headers = cells.map((cell) => fieldsByHeader.get(headerName(cell)));
    if (requiredColumns.every((field) => headers.includes(field))) {
      if (headerRow !== -1)
        rowError(index, "found a second line table. Import one bill at a time.");
      headerRow = index;
      for (const [column, field] of headers.entries()) {
        if (!field) continue;
        if (positions.has(field)) rowError(index, `more than one ${columns[field][0]} column.`);
        positions.set(field, column);
      }
      continue;
    }

    if (headerRow === -1) {
      const [label = "", value = "", ...extra] = cells.filter(Boolean);
      const field = fieldsByHeader.get(headerName(label));
      if (field && Object.hasOwn(billColumns, field)) {
        if (extra.length) rowError(index, "use one bill label and value per row.");
        setBillField(capture, field as BillField, value, index);
        checkCaptureRow(capture, blankLine, index);
      } else if (strict) {
        rowError(index, "review the unrecognized bill heading before saving.");
      } else if (value) {
        rowError(index, "expected a bill label and value or a Description, Qty and Rate header.");
      }
      continue;
    }

    if (capture.items.length >= maxLines) rowError(index, "a bill can have up to 50 lines.");
    if (cells.slice(rows[headerRow]!.length).some(Boolean))
      rowError(index, "found values beyond the header columns.");
    if (strict && cells.some((value, column) => value && ![...positions.values()].includes(column)))
      rowError(index, "review the extra columns. Only INR purchase invoices are supported.");
    const cell = (field: Column) => cells[positions.get(field) ?? -1] ?? "";
    const item: CaptureLine = {
      description: cell("description"),
      quantity: sheetNumber(cell("quantity"), "quantity"),
      rate: sheetNumber(cell("rate"), "rate"),
      tax: sheetNumber(cell("tax"), "tax"),
      unit: cell("unit"),
      hsn: cell("hsn"),
    };
    if (!item.description) rowError(index, "enter a Description.");
    if (
      !/^\d+(?:\.0{1,2})?$/.test(item.quantity) ||
      !Number.isSafeInteger(Number(item.quantity)) ||
      Number(item.quantity) <= 0
    )
      rowError(index, "enter a positive whole Qty.");
    if (!Number.isSafeInteger(sheetHundredths(item.rate)))
      rowError(index, "enter a non-negative Rate with up to two decimal places.");
    const tax = sheetHundredths(item.tax);
    if (cell("tax") && (!Number.isSafeInteger(tax) || tax > 10000))
      rowError(index, "enter GST from 0 to 100% with up to two decimal places.");
    if (item.hsn && !isHsnCode(item.hsn)) rowError(index, "enter 4, 6 or 8 HSN/SAC digits.");
    for (const field of billFields) setBillField(capture, field, cell(field), index);
    checkCaptureRow(capture, item, index);
    capture.items.push(item);
  }
  if (headerRow === -1) throw new Error("Include a header with Description, Qty and Rate.");
  if (!capture.items.length)
    rowError(headerRow, "include at least one bill line below the header.");
  return capture;
}
