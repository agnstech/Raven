import * as NodeCrypto from "node:crypto";
import type { Books, Item } from "../books.ts";
import {
  mainQuantity,
  stockBalances,
  type WarehouseCommand,
  type Warehouse,
  isHsnCode,
  usesStockItem,
  type InventoryCommand,
  type StockItem,
} from "../inventory.ts";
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
  if (
    current?.lots?.length &&
    (current.unit !== item.unit || current.openingQty !== item.openingQty)
  )
    throw new Problem("Release tracked stock before changing its unit or opening quantity.");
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
    ...(current?.lots ? { lots: current.lots } : {}),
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

export function saveWarehouse(
  warehouses: Warehouse[],
  c: Extract<WarehouseCommand, { type: "saveWarehouse" }>,
) {
  const name = required(c.name, "warehouse name", 80);
  if (c.id !== undefined && !warehouses.some((w) => w.id === c.id))
    throw new Problem("Warehouse not found.");
  if (
    name.toUpperCase() === "MAIN" ||
    warehouses.some((w) => w.id !== c.id && w.name.toUpperCase() === name.toUpperCase())
  )
    throw new Problem("Choose a unique warehouse name.");
  return { id: c.id ?? NodeCrypto.randomUUID(), name };
}

export function transferStock(
  books: Books,
  c: Extract<WarehouseCommand, { type: "transferStock" }>,
  describe: (detail: string) => void,
) {
  const balance = stockBalances(books).get(c.itemId);
  if (!balance) throw new Problem("Select an existing item.");
  const { item } = balance;
  const lots = (item.lots ?? []).map((lot) => ({ ...lot }));
  const source = lots.find((lot) => lot.id === c.source);
  if (!source && c.source !== "main") throw new Problem("Select an existing stock position.");
  const name = (id: string) =>
    id === "main" ? "Main" : books.warehouses?.find((w) => w.id === id)?.name;
  const destination = name(c.destination);
  if (!destination || typeof c.release !== "boolean")
    throw new Problem("Select an existing warehouse.");
  const qty = whole(c.quantity, "Quantity");
  if (!qty || BigInt(qty) > (source ? BigInt(source.quantity) : mainQuantity(balance)))
    throw new Problem("Enter a positive quantity within available stock.");
  const field = (value: string) => (value === "" ? "" : required(value, "tracking code", 64));
  const batch = field(c.batch),
    serial = field(c.serial),
    expiry = field(c.expiry);
  if (
    expiry &&
    (!/^\d{4}-\d\d-\d\d$/.test(expiry) ||
      !Number.isFinite(Date.parse(expiry)) ||
      new Date(expiry).toISOString().slice(0, 10) !== expiry)
  )
    throw new Problem("Enter a valid expiry date.");
  if (c.release && (!source || c.destination !== "main" || batch || serial || expiry))
    throw new Problem("Release stock to unassigned Main only.");
  if (
    source &&
    !c.release &&
    (batch !== source.batch || serial !== source.serial || expiry !== source.expiry)
  )
    throw new Problem("Keep tracking details during transfers.");
  if (
    !c.release &&
    (source
      ? source.warehouse === c.destination
      : c.destination === "main" && !batch && !serial && !expiry)
  )
    throw new Problem("Choose another warehouse or assign tracking details.");
  if (
    serial &&
    (qty !== 1 ||
      books.stockItems.some((i) =>
        i.lots?.some((l) => l.id !== source?.id && l.serial.toUpperCase() === serial.toUpperCase()),
      ))
  )
    throw new Problem("Use one unit per unique serial number.");
  if (
    batch &&
    lots.some((l) => l.batch.toUpperCase() === batch.toUpperCase() && l.expiry !== expiry)
  )
    throw new Problem("Use the existing expiry for this batch.");
  if (source) source.quantity -= qty;
  if (!c.release) {
    const target = lots.find(
      (l) =>
        l.warehouse === c.destination &&
        l.batch === batch &&
        l.serial === serial &&
        l.expiry === expiry,
    );
    if (target) target.quantity = whole(target.quantity + qty, "Combined quantity");
    else
      lots.push({
        id: NodeCrypto.randomUUID(),
        warehouse: c.destination,
        quantity: qty,
        batch,
        serial,
        expiry,
      });
  }
  describe(
    [
      item.sku,
      qty,
      item.unit,
      name(source?.warehouse ?? "main"),
      "→",
      destination,
      c.release ? "released" : "",
      (source?.batch || batch) && "Batch " + (source?.batch || batch),
      (source?.serial || serial) && "Serial " + (source?.serial || serial),
      (source?.expiry || expiry) && "Expiry " + (source?.expiry || expiry),
    ]
      .filter(Boolean)
      .join(" "),
  );
  return { ...item, lots: lots.filter((l) => l.quantity > 0) };
}
