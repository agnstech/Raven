import { expect, it } from "vite-plus/test";
import { line, normalizePastedNumber, parseLine, pasteLines } from "./billingLines";

it("reads the displayed Excel columns and preserves codes and exact paise", () => {
  const text = [
    "Description\tHSN/SAC\tQty\tUnit\tRate (₹)\tGST (%)",
    '"Pipe 2"""\t00123\t1,000\tpcs\t₹1,23,456.75\t12.50%',
    "Delivery\t\t1\t\t.50\t",
    "",
  ].join("\r\n");
  const { items, added } = pasteLines(text, [line()], false);
  expect(added).toBe(2);
  expect(normalizePastedNumber(" ₹1,23,456.75 ", "rate")).toBe("123456.75");
  expect(normalizePastedNumber("1,25", "rate")).toBe("1,25");
  expect(items.map((row) => parseLine(row, false))).toEqual([
    {
      description: 'Pipe 2"',
      hsn: "00123",
      quantity: 1000,
      unit: "pcs",
      rate: 12345675,
      taxBps: 1250,
    },
    { description: "Delivery", hsn: "", quantity: 1, unit: "", rate: 50, taxBps: 0 },
  ]);
});

it("appends manual lines without changing stock, partial edits or hidden GST", () => {
  const stock = line(
    { itemId: "s", description: "Box", unit: "pcs", quantity: 2, rate: 500, taxBps: 500 },
    4,
  );
  const partial = { ...line(undefined, 6), quantity: "3" };
  const existing = [stock, partial];
  const { items } = pasteLines("Box\t1\t34\nFreight\t1\t0", existing, true);
  expect(items.slice(0, 2)).toEqual([stock, partial]);
  expect(items.map((row) => row.key)).toEqual(["4", "6", "7", "8"]);
  expect(items.map((row) => row.itemId)).toEqual(["s", "", "", ""]);
  expect(existing).toHaveLength(2);
  expect(pasteLines("Box\t1\t34", [stock, line(undefined, 8)], false).items[1]?.key).toBe("8");
  expect(() => pasteLines("Box\t1\t34\t5%", existing, true)).toThrow(/GST treatment/);
});

it("rejects the entire range and identifies the offending spreadsheet row", () => {
  const existing = [line()];
  for (const invalid of [
    "\t1\t10\t0",
    "Box\t1.5\t10\t0",
    "Box\t0\t10\t0",
    "Box\t1\t-1\t0",
    "Box\t1\t1,25\t0",
    "Box\t1\t1.234\t0",
    "Box\t1\t1\t101%",
    "Box\t1\t1\t%",
    "Box\t1\t1",
    "Box\t1\t1\t0\textra",
    "Box\0\t1\t1\t0",
    '"Box\nname"\t1\t1\t0',
    "x".repeat(1001) + "\t1\t10\t0",
  ]) {
    expect(() =>
      pasteLines("Description\tQty\tRate\tGST\nGood\t1\t2\t0\n" + invalid, existing, false),
    ).toThrow(/Row 3/);
  }
  expect(existing).toEqual([line()]);
});

it("requires a header for five columns so an amount cannot be mistaken for a rate", () => {
  expect(() => pasteLines("Box\t2\t100\t5\t210", [line()], false)).toThrow(/header/);
  const { items } = pasteLines("Item\tHSN\tQty\tUnit\tRate\nBox\t001\t2\tpcs\t100", [line()], true);
  expect(items[0]).toMatchObject({
    description: "Box",
    quantity: "2",
    hsn: "001",
    rate: "100",
    tax: "",
  });
});

it("enforces the document limit and checks aggregate amounts with existing lines", () => {
  const text = "Work\t1\t100\n".repeat(500);
  const rows = pasteLines(text, [line()], false).items;
  expect(rows).toHaveLength(500);
  expect(() => pasteLines("More\t1\t1", rows, false)).toThrow(/500/);
  expect(() => pasteLines("More\t1\t90071992547409.90", rows.slice(0, 1), false)).toThrow(
    /too large/,
  );
});
