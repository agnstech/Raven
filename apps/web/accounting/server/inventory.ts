import * as NodeCrypto from "node:crypto";
import type { Books, Item } from "../books.ts";
import { isHsnCode, usesStockItem, type InventoryCommand, type StockItem } from "../inventory.ts";
import { Problem } from "./ledger.ts";

function required(value: string, label: string, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\0\r\n]/.test(value))
    throw new Problem("Enter a valid " + label + " (up to " + max + " characters).");
  return value.trim();
}

function whole(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Problem(label + " must be a non-negative whole number.");
  return value;
}

export function applyStockItem(
  books: Pick<Books, "stockItems" | "invoices" | "orders" | "quotations">,
  c: InventoryCommand,
): StockItem {
  const { id, item } = c;
  if (!item || typeof item !== "object" || Array.isArray(item))
    throw new Problem("Invalid stock item.");
  const current = books.stockItems.find((x) => x.id === id);
  if (id !== undefined && !current) throw new Problem("Stock item not found.", 404);
  const sku = required(item.sku, "SKU", 64);
  if (books.stockItems.some((x) => x.id !== id && x.sku.toUpperCase() === sku.toUpperCase()))
    throw new Problem("This SKU is already in use. Choose a unique SKU.");
  const unit = required(item.unit, "unit", 50);
  // Older clients omit the default. An explicit empty string clears it.
  const hsn = item.hsn === undefined ? (current?.hsn ?? "") : item.hsn;
  if (typeof hsn !== "string" || (hsn !== "" && !isHsnCode(hsn)))
    throw new Problem("Use 4, 6 or 8 digits for HSN/SAC, or leave it blank.");
  if (current && current.unit !== unit && usesStockItem(books, current.id))
    throw new Problem(
      "This unit is already used on a document. Create a new item to change units.",
    );
  if (item.taxBps > 10000) throw new Problem("GST cannot exceed 100%.");
  return {
    id: current?.id ?? NodeCrypto.randomUUID(),
    sku,
    name: required(item.name, "name", 160),
    unit,
    ...(hsn ? { hsn } : {}),
    openingQty: whole(item.openingQty, "Opening quantity"),
    ...(item.openingUnitCost === undefined
      ? {}
      : { openingUnitCost: whole(item.openingUnitCost, "Opening unit cost in paise") }),
    reorderLevel: whole(item.reorderLevel, "Reorder level"),
    rate: whole(item.rate, "Rate in paise"),
    taxBps: whole(item.taxBps, "Tax in basis points"),
  };
}

export function validateStockLine(books: Pick<Books, "stockItems">, line: Item): void {
  if (line.itemId === undefined) return;
  const item = books.stockItems.find((x) => x.id === line.itemId);
  if (!item) throw new Problem("Select a stock item from this company.");
  if (line.unit !== item.unit) throw new Problem("Use the stock item's unit (" + item.unit + ").");
}
