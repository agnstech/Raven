import { totals, type Item } from "./books.ts";
import { decimal, rateText } from "./inventory.ts";

export function line(item?: Item, index = 0) {
  return {
    key: String(index),
    itemId: item?.itemId ?? "",
    hsn: item?.hsn ?? "",
    unit: item?.unit ?? "",
    description: item?.description ?? "",
    quantity: String(item?.quantity ?? 1),
    rate: item ? rateText(item.rate) : "",
    tax: item?.taxBps ? String(item.taxBps / 100) : "",
  };
}
export type Line = ReturnType<typeof line>;

export function parseLine(row: Line, noGst: boolean): Item {
  return {
    ...(row.itemId ? { itemId: row.itemId } : {}),
    hsn: row.hsn,
    unit: row.unit,
    description: row.description.trim(),
    quantity: /^\d+$/.test(row.quantity) ? Number(row.quantity) : NaN,
    rate: decimal(row.rate),
    taxBps: row.tax && !noGst ? decimal(row.tax) : 0,
  };
}

export function lineError(item: Item) {
  if (!item.description) return "enter a description.";
  if (!Number.isSafeInteger(item.quantity) || item.quantity < 1)
    return "enter a positive whole quantity.";
  if (!Number.isSafeInteger(item.rate) || item.rate < 0)
    return "enter a non-negative rate with up to two decimal places.";
  if (!Number.isSafeInteger(item.taxBps) || item.taxBps < 0 || item.taxBps > 10000)
    return "enter tax from 0 to 100% with up to two decimal places.";
  return "";
}

function ungroup(value: string) {
  // Strip only valid Indian or international grouping, never a decimal comma.
  return /^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(value)
    ? value.replaceAll(",", "")
    : value;
}

export function normalizePastedNumber(value: string, column: "quantity" | "rate" | "tax") {
  const text = value.trim();
  if (column === "tax") return text.replace(/\s*%$/, "");
  return ungroup(column === "rate" ? text.replace(/^₹\s*/, "") : text);
}

function isHeader(cells: string[]) {
  const names = cells.map((cell) => cell.toLowerCase().replace(/[\s/₹()%]/g, "")).join("\t");
  return /^(description|item)\t((hsn|hsnsac)\t(qty|quantity)\tunit|qty|quantity)\t(rate|price)(\t(gst|tax))?$/.test(
    names,
  );
}

export function pasteLines(text: string, existing: Line[], noGst: boolean) {
  if (text.length > 1_000_000) throw new Error("Copy a smaller range of cells.");
  const last = existing.at(-1);
  const reuse =
    last &&
    !last.itemId &&
    !last.description &&
    !last.hsn &&
    !last.unit &&
    last.quantity === "1" &&
    !last.rate &&
    !last.tax;
  const kept = reuse ? existing.slice(0, -1) : existing;
  const firstKey = last ? Number(last.key) + (reuse ? 0 : 1) : 0;
  const rows: Line[] = [];
  const amounts = kept.map((row) => parseLine(row, noGst)).filter((item) => !lineError(item));
  let width = 0;
  for (const [index, raw] of text.split(/\r\n?|\n/).entries()) {
    if (!raw.trim()) continue;
    const prefix = "Row " + (index + 1) + " — ";
    if (raw.includes("\0")) throw new Error(prefix + "remove invalid characters.");
    const cells = raw.split("\t").map((value) => {
      const cell = value.trim();
      if (!cell.startsWith('"')) return cell;
      if (!/^"(?:[^"]|"")*"$/.test(cell))
        throw new Error(prefix + "remove embedded tabs or line breaks and check quotes.");
      return cell.slice(1, -1).replaceAll('""', '"').trim();
    });
    if (!width) {
      width = cells.length;
      if (isHeader(cells)) continue;
      if (width === 5)
        throw new Error(prefix + "include the HSN/SAC and Unit headers or copy all six columns.");
    }
    if (width < 3 || width > 6)
      throw new Error(prefix + "copy Description, Qty, Rate and optional GST, or the full line.");
    if (cells.length !== width)
      throw new Error(prefix + "expected " + width + " columns. Check the copied range.");
    if (kept.length + rows.length >= 500) throw new Error("A document can have up to 500 lines.");
    const [description = "", hsn = "", quantity = "", unit = "", rate = "", tax = ""] =
      width >= 5 ? cells : [cells[0], "", cells[1], "", cells[2], cells[3]];
    if (description.length > 1000 || hsn.length > 64 || unit.length > 50)
      throw new Error(
        prefix + "limit description to 1,000 characters, HSN/SAC to 64 and unit to 50.",
      );
    const row = {
      ...line(undefined, firstKey + rows.length),
      description,
      hsn,
      unit,
      quantity: normalizePastedNumber(quantity, "quantity"),
      rate: normalizePastedNumber(rate, "rate"),
      tax: normalizePastedNumber(tax, "tax"),
    };
    const item = parseLine(row, false);
    const error = lineError(item);
    if (error) throw new Error(prefix + error);
    if (tax && !row.tax) throw new Error(prefix + "enter a number before the % sign.");
    if (noGst && item.taxBps) throw new Error(prefix + "remove GST or change the GST treatment.");
    if (noGst) row.tax = "";
    rows.push(row);
    amounts.push(item);
  }
  if (!rows.length) throw new Error("Copy at least one item with a quantity and rate.");
  totals(amounts);
  return { items: [...kept, ...rows], added: rows.length };
}
