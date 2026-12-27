import { expect, it } from "vite-plus/test";
import { manualGstPortals } from "./gstProvider.ts";

it("defaults to manual GSTIN lookup and both document portals", () => {
  expect(manualGstPortals().map(({ capability }) => capability)).toEqual([
    "lookupGstin",
    "generateIrn",
    "generateEwayBill",
  ]);
});

it("keeps e-way generation separate from IRN generation and GSTIN lookup", () => {
  const portals = manualGstPortals({
    lookupGstin: true,
    generateIrn: true,
    generateEwayBill: false,
  });
  expect(portals.map(({ capability }) => capability)).toEqual(["generateEwayBill"]);
});
