import { formatPaise } from "./financialStatements.ts";
import { stockHistory, type StockBalance } from "./inventory.ts";

// All operands are non-negative. Round once per document, half up to the paise.
function rounded(value: bigint, units: bigint) {
  return (value + units / 2n) / units;
}

export function valueStock(balance: StockBalance, asOf?: string) {
  const { item } = balance;
  const opening = BigInt(item.openingQty);
  const openingValue =
    opening === 0n
      ? 0n
      : item.openingUnitCost === undefined
        ? null
        : opening * BigInt(item.openingUnitCost);
  let onHand = opening;
  let value = openingValue;
  let received = 0n;
  let purchases = 0n;
  let sold = 0n;
  let saleCost: bigint | null = 0n;
  let shortfall = false;
  let returnMismatch = false;
  const remainingSales = new Map<string, { units: bigint; cost: bigint }>();
  const movements = [];
  for (const movement of stockHistory(balance)) {
    const { invoice, document, change, purchaseValue, onHand: next } = movement;
    if (asOf && document.date > asOf) break;
    shortfall ||= next < 0n;
    let cost: bigint | null;
    switch (document.kind) {
      case "purchase":
        received += change;
        purchases += purchaseValue;
        cost = purchaseValue;
        break;
      case "debit":
        received += change;
        purchases -= purchaseValue;
        cost = purchaseValue;
        // Intervening sales can leave less value in the pool than the supplier credit.
        if (value !== null && next >= 0n && (cost > value || (next === 0n && cost !== value)))
          returnMismatch = true;
        break;
      case "sale":
        sold -= change;
        // Relieve the proportion of the pool, never a rounded display rate times quantity.
        cost = value === null || next < 0n ? null : rounded(value * -change, onHand);
        saleCost = saleCost === null || cost === null ? null : saleCost + cost;
        if (cost !== null) remainingSales.set(invoice.id, { units: -change, cost });
        break;
      case "credit": {
        sold -= change;
        // Draw from the original sale's remaining cost so partial returns cannot over-restore it.
        const sale = remainingSales.get(invoice.id);
        cost = null;
        if (sale && sale.units >= change) {
          cost = rounded(sale.cost * change, sale.units);
          sale.cost -= cost;
          sale.units -= change;
        }
        saleCost = saleCost === null || cost === null ? null : saleCost - cost;
        break;
      }
    }
    if (next === 0n) value = 0n;
    else if (next < 0n || cost === null) value = null;
    // Only the surplus of this receipt remains. Never assign a retroactive sale cost.
    else if (onHand < 0n) value = rounded(cost * next, change);
    else if (value !== null && change > 0n) value += cost;
    else if (value !== null) value = cost > value ? null : value - cost;
    onHand = next;
    movements.push({ ...movement, cost, value });
  }
  const average = value === null || onHand <= 0n ? null : rounded(value, onHand);
  const notes = [];
  if (openingValue === null) notes.push("Missing opening cost");
  if (shortfall) notes.push(onHand < 0n ? "Backorder" : "Earlier backorder");
  if (returnMismatch) notes.push("Check supplier return cost");
  return {
    movements,
    row: {
      item,
      opening,
      openingValue,
      received,
      purchases,
      sold,
      saleCost,
      onHand,
      average,
      value,
      notes,
    },
  };
}

type ValuationRow = ReturnType<typeof valueStock>["row"];

export function valuationReport(balances: Iterable<StockBalance>, asOf: string, search = "") {
  const rows: ValuationRow[] = [];
  const query = search.trim().toLowerCase();
  let closing = 0n;
  let excluded = 0;
  let flagged = 0;
  for (const balance of balances) {
    const { name, sku } = balance.item;
    if (!(sku + " " + name).toLowerCase().includes(query)) continue;
    const { row } = valueStock(balance, asOf);
    rows.push(row);
    if (row.value === null) excluded++;
    else closing += row.value;
    if (row.notes.length) flagged++;
  }
  return { asOf, rows, closing: excluded === rows.length ? null : closing, excluded, flagged };
}

function csvText(value: string) {
  const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function valuationCsv(report: ReturnType<typeof valuationReport>) {
  const amount = (value: bigint | null) => (value === null ? "" : formatPaise(value, "csv"));
  const lines = [
    [
      "As of",
      "SKU",
      "Item",
      "Unit",
      "Opening qty",
      "Opening unit cost (INR)",
      "Opening value (INR)",
      "Net purchased qty",
      "Net purchases ex GST (INR)",
      "Net sold qty",
      "Net sales at cost (INR)",
      "Closing qty",
      "Weighted moving average (INR)",
      "Closing value (INR, management estimate)",
      "Notes",
    ]
      .map(csvText)
      .join(","),
  ];
  for (const row of report.rows) {
    const { item } = row;
    lines.push(
      [
        csvText(report.asOf),
        csvText(item.sku),
        csvText(item.name),
        csvText(item.unit),
        row.opening,
        item.openingUnitCost === undefined ? "" : formatPaise(item.openingUnitCost, "csv"),
        amount(row.openingValue),
        row.received,
        amount(row.purchases),
        row.sold,
        amount(row.saleCost),
        row.onHand,
        amount(row.average),
        amount(row.value),
        csvText(row.notes.join(" · ")),
      ].join(","),
    );
  }
  return "\ufeff" + lines.join("\r\n");
}
