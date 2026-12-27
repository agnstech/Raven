import type { Books, Invoice } from "./books.ts";
import type { Note } from "./notes.ts";

export interface Warehouse {
  id: string;
  name: string;
}
export interface StockLot {
  id: string;
  warehouse: string;
  quantity: number;
  batch: string;
  serial: string;
  expiry: string;
}
export type WarehouseCommand =
  | { type: "saveWarehouse"; id?: string; name: string }
  | {
      type: "transferStock";
      itemId: string;
      source: string;
      destination: string;
      quantity: number;
      batch: string;
      serial: string;
      expiry: string;
      release: boolean;
    };

export function mainQuantity(balance: StockBalance) {
  return (balance.item.lots ?? []).reduce((qty, lot) => qty - BigInt(lot.quantity), balance.onHand);
}

export interface StockItem {
  lots?: StockLot[];
  id: string;
  sku: string;
  name: string;
  unit: string;
  hsn?: string;
  openingQty: number;
  openingUnitCost?: number; // Paise. Omitted means unknown, including on older items.
  reorderLevel: number;
  rate: number;
  taxBps: number;
}

export type InventoryCommand = {
  type: "saveStockItem";
  id?: string;
  item: Omit<StockItem, "id">;
};

export function isHsnCode(value: string) {
  return /^(?:\d{4}|\d{6}|\d{8})$/.test(value);
}

export function stockMatches(item: StockItem, query: string) {
  return !query || [item.sku, item.name, item.hsn].join(" ").toLowerCase().includes(query);
}

export function decimal(value: string) {
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(2, "0"));
}

export function rateText(paise: number) {
  return Math.floor(paise / 100) + "." + String(paise % 100).padStart(2, "0");
}

export function usesStockItem(
  books: Pick<Books, "invoices" | "quotations" | "orders">,
  id: string,
) {
  return [books.invoices, books.quotations, books.orders].some((docs) =>
    docs.some((doc) => doc.items.some((line) => line.itemId === id)),
  );
}

export interface StockBalance {
  item: StockItem;
  onHand: bigint;
  movements: {
    invoice: Invoice;
    document: Invoice | Note;
    sequence: number;
    change: bigint;
    purchaseValue: bigint;
  }[];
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
  // A draft can be created before a same-day purchase and issued after it.
  const order = new Map<string, number>();
  const movementIds = new Map<string, string[]>();
  for (const source of [...(books.orders ?? []), ...(books.quotations ?? [])]) {
    if (source.fulfillments)
      movementIds.set(source.id, source.fulfillments.map((m) => m.id).reverse());
  }
  for (const event of books.audit ?? []) {
    if (event.action === "recordFulfillment") {
      const movementId = movementIds.get(event.target)?.pop();
      if (movementId) order.set(movementId, event.revision);
    }
    if (
      event.action === "saveInvoice" ||
      event.action === "approveAndIssue" ||
      event.action === "issueNote"
    )
      order.set(event.target, event.revision);
  }
  function add(
    invoice: Invoice,
    document: Invoice | Note,
    itemId: string,
    change: bigint,
    purchaseValue: bigint,
  ) {
    const balance = balances.get(itemId);
    if (!balance) return;
    balance.onHand += change;
    // Combine repeated lines before rounding the cost of a sale or return.
    let movement = balance.movements.at(-1);
    if (movement?.document !== document) {
      movement = {
        invoice,
        document,
        sequence: order.get(document.id) ?? 0,
        change: 0n,
        purchaseValue: 0n,
      };
      balance.movements.push(movement);
    }
    movement.change += change;
    movement.purchaseValue += purchaseValue;
  }
  const issued = new Map<string, Invoice>();
  const physical = [...(books.orders ?? []), ...(books.quotations ?? [])].flatMap(
    (order) => order.fulfillments ?? [],
  );
  for (const invoice of [...books.invoices, ...physical]) {
    if (invoice.status !== "issued") continue;
    if (books.notes?.length) issued.set(invoice.id, invoice);
    if (invoice.fulfillment) continue;
    for (const { itemId, quantity, rate } of invoice.items) {
      if (!itemId) continue;
      const units = BigInt(quantity);
      if (invoice.kind === "purchase") add(invoice, invoice, itemId, units, units * BigInt(rate));
      else add(invoice, invoice, itemId, -units, 0n);
    }
  }
  for (const note of books.notes ?? []) {
    const invoice = issued.get(note.invoiceId);
    if (!invoice || note.reversed || note.date < invoice.date) continue;
    for (const { index, quantity, subtotal } of note.lines) {
      const itemId = invoice.items[index]?.itemId;
      if (!itemId) continue;
      if (note.kind === "debit") add(invoice, note, itemId, -BigInt(quantity), BigInt(subtotal));
      else add(invoice, note, itemId, BigInt(quantity), 0n);
    }
  }
  return balances;
}

export function stockHistory(balance: StockBalance) {
  let onHand = BigInt(balance.item.openingQty);
  return balance.movements
    .toSorted((a, b) => a.document.date.localeCompare(b.document.date) || a.sequence - b.sequence)
    .map((movement) => {
      onHand += movement.change;
      return { ...movement, onHand };
    });
}
