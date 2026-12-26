import type { Books, Invoice } from "./books.ts";

export interface StockItem {
  id: string;
  sku: string;
  name: string;
  unit: string;
  openingQty: number;
  reorderLevel: number;
  rate: number;
  taxBps: number;
}

export type InventoryCommand = {
  type: "saveStockItem";
  id?: string;
  item: Omit<StockItem, "id">;
};

export function decimal(value: string) {
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(2, "0"));
}

export function rateText(paise: number) {
  return Math.floor(paise / 100) + "." + String(paise % 100).padStart(2, "0");
}

export function usesStockItem(books: Books, id: string) {
  return books.invoices.some((doc) => doc.items.some((line) => line.itemId === id));
}

interface StockBalance {
  item: StockItem;
  onHand: bigint;
  movements: { invoice: Invoice; change: bigint }[];
}

// A document can contain the same item on several lines at different rates.
export function stockQuantities(lines: Invoice["items"]) {
  const quantities = new Map<string, bigint>();
  for (const { itemId, quantity } of lines) {
    if (itemId) quantities.set(itemId, (quantities.get(itemId) ?? 0n) + BigInt(quantity));
  }
  return quantities;
}

export function stockBalances(books: Books) {
  const balances = new Map<string, StockBalance>();
  for (const item of books.stockItems ?? []) {
    balances.set(item.id, { item, onHand: BigInt(item.openingQty), movements: [] });
  }
  if (!balances.size) return balances;
  for (const invoice of books.invoices) {
    if (invoice.status !== "issued") continue;
    for (const [id, quantity] of stockQuantities(invoice.items)) {
      const balance = balances.get(id);
      if (!balance) continue;
      const change = invoice.kind === "sale" ? -quantity : quantity;
      balance.onHand += change;
      balance.movements.push({ invoice, change });
    }
  }
  return balances;
}

export function stockHistory(balance: StockBalance) {
  let onHand = BigInt(balance.item.openingQty);
  return balance.movements
    .toSorted((a, b) => a.invoice.date.localeCompare(b.invoice.date))
    .map(({ invoice, change }) => {
      onHand += change;
      return { invoice, change, onHand };
    });
}
