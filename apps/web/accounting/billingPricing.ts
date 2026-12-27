import type { Party } from "./books.ts";
import { line, type Line } from "./billingLines.ts";
import { rateText, type StockItem } from "./inventory.ts";

export function customerRate(item: StockItem, terms?: Party["salesTerms"]) {
  const fixed = terms?.prices.find((p) => p.itemId === item.id && p.unit === item.unit);
  if (fixed) return { rate: fixed.rate, label: "Customer rate" };
  const discount = terms?.discountBps;
  if (!discount) return { rate: item.rate, label: "List rate" };
  const rate = Number((BigInt(item.rate) * BigInt(10000 - discount) + 5000n) / 10000n);
  return { rate, label: discount / 100 + "% off list" };
}

export function stockLine(row: Line, item: StockItem, terms?: Party["salesTerms"]): Line {
  return {
    ...row,
    itemId: item.id,
    description: item.name,
    unit: item.unit,
    hsn: item.hsn ?? "",
    rate: rateText(customerRate(item, terms).rate),
    tax: String(item.taxBps / 100),
  };
}

export function scanStock(
  rows: Line[],
  item: StockItem,
  terms?: Party["salesTerms"],
): Line[] | undefined {
  const fresh = stockLine(line(), item, terms);
  const index = rows.findIndex(
    (row) =>
      row.itemId === item.id &&
      row.description === fresh.description &&
      row.unit === fresh.unit &&
      row.hsn === fresh.hsn &&
      row.rate === fresh.rate &&
      row.tax === fresh.tax &&
      /^[1-9]\d*$/.test(row.quantity) &&
      Number.isSafeInteger(Number(row.quantity) + 1),
  );
  if (index >= 0)
    return rows.map((row, i) =>
      i === index ? { ...row, quantity: String(Number(row.quantity) + 1) } : row,
    );
  const blank = rows.findIndex(
    (row) =>
      !row.itemId &&
      !row.description &&
      !row.unit &&
      !row.hsn &&
      !row.tax &&
      !row.rate &&
      row.quantity === "1",
  );
  if (blank >= 0) return rows.map((row, i) => (i === blank ? { ...fresh, key: row.key } : row));
  if (rows.length >= 500) return;
  return [...rows, { ...fresh, key: String(Math.max(...rows.map((row) => Number(row.key))) + 1) }];
}
