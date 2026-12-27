import { expect, it } from "vite-plus/test";
import { code128, labelError, skuIndex } from "./inventoryBarcode.ts";

it("renders Code 128 B with a weighted checksum, stop symbol and ten-module quiet zones", () => {
  const { modules, path } = code128("AB");
  // Start B, A, B, checksum 102, stop
  const widths = ["211214", "111323", "131123", "411131", "2331112"].join("");
  let x = 10;
  const bars = [];
  for (const [i, width] of Array.from(widths).entries()) {
    if (i % 2 === 0) bars.push(`M${x} 0h${width}v50h-${width}Z`);
    x += Number(width);
  }
  expect(path).toBe(bars.join(""));
  expect(modules).toBe(x + 10);
});

it("keeps leading zeros and blocks ambiguous or unprintable SKUs", () => {
  const index = skuIndex([
    { id: "1", sku: "001" },
    { id: "2", sku: "a1" },
    { id: "3", sku: " A1 " },
  ]);
  expect(index.get("001")).toBe("1");
  expect(index.get("1")).toBeUndefined();
  expect(index.get("a1")).toBeNull();
  expect(labelError("001", index)).toBe("");
  for (const sku of ["", "A1", " x", "x\ty", "नमक", "x".repeat(25)]) {
    expect(labelError(sku, index)).toBeTruthy();
  }
  expect(code128("x".repeat(24)).modules * 0.254).toBeLessThan(90);
});
