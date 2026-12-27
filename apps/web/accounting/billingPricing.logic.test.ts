import { expect, it } from "vite-plus/test";
import { line, parseLine } from "./billingLines";
import { customerRate, scanStock } from "./billingPricing";
import { totals } from "./books";
import { billingHistory } from "./billingHistory";
import type { Invoice } from "./books";

const item = {
  id: "sku1",
  sku: "001",
  name: "Part",
  unit: "pc",
  rate: 105,
  taxBps: 1800,
  reorderLevel: 0,
  openingQty: 0,
};
const terms = { discountBps: 5000, prices: [{ itemId: item.id, unit: item.unit, rate: 45 }] };
it("rounds half a paise up before GST and never stacks a discount onto a negotiated price", () => {
  expect(customerRate(item, terms).rate).toBe(45);
  expect(customerRate({ ...item, unit: "box" }, terms).rate).toBe(53);
  expect(customerRate({ ...item, rate: Number.MAX_SAFE_INTEGER, unit: "box" }, terms).rate).toBe(
    4503599627370496,
  );
  const rows = scanStock([line()], item, terms)!;
  expect(totals(rows.map((row) => parseLine(row, false))).total).toBe(53);
  expect(scanStock([line()], item)?.[0]?.rate).toBe("1.05");
});
it("adds repeated scans without overwriting a manual price or exceeding the line limit", () => {
  const rows = scanStock([line()], item, terms)!;
  const twice = scanStock(rows, item, terms)!;
  expect(twice).toHaveLength(1);
  expect(twice[0]?.quantity).toBe("2");
  const manual = { ...twice[0]!, rate: "0.32" };
  expect(scanStock([manual], item, terms)?.map((x) => x.rate)).toEqual(["0.32", "0.45"]);
  expect(
    scanStock(
      Array.from({ length: 500 }, () => ({ ...manual })),
      item,
      terms,
    ),
  ).toBeUndefined();
});
it("keeps the exact unpaid exposure beyond the safe integer range", () => {
  const invoice = {
    kind: "sale",
    partyId: "p",
    status: "issued",
    paid: 0,
    total: Number.MAX_SAFE_INTEGER,
    items: [],
  } as unknown as Invoice;
  const history = billingHistory(
    { invoices: [invoice, { ...invoice, total: 3, credited: 1 }], advances: [] },
    "p",
    "sale",
    "",
  );
  expect(history.exactOutstanding).toBe(9007199254740993n);
});
