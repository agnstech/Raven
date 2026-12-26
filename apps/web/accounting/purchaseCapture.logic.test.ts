import { describe, expect, it } from "vite-plus/test";
import { emptyDetails, type Party } from "./books.ts";
import {
  captureDraft,
  matchCaptureSupplier,
  readCapture,
  type Capture,
} from "./purchaseCapture.ts";

const supplier: Party = {
  ...emptyDetails,
  name: "Test supplier",
  id: "s",
  role: "supplier",
  taxId: "29AAAAA0300L1Z8",
};
const line = { description: "Goods", quantity: "2.00", rate: "100.25", tax: "18" };
const bill: Capture = {
  supplier: supplier.name,
  reference: "B1",
  date: "2026-05-01",
  dueDate: "2026-05-10",
  total: "236.59",
  items: [line],
};
const printed = { ...bill, supplierGstin: " 29aaaaa0300l1z8 " };
function draft(input: Capture, party = supplier) {
  return captureDraft({ parties: [party], invoices: [] }, input, party.id, "local");
}

describe("purchase capture", () => {
  it("keeps the legacy shape and rejects unexpected or mistyped response fields", () => {
    expect(readCapture(bill)).toStrictEqual(bill);
    for (const value of [
      { ...bill, partyId: "s" },
      { ...bill, supplierGstin: null },
      { ...bill, items: [{ ...line, itemId: "x" }] },
      { ...bill, items: [{ ...line, hsn: 1234 }] },
      { ...bill, items: [{ ...line, unit: "KGS\n" }] },
    ]) {
      expect(() => readCapture(value)).toThrow();
    }
  });

  it("matches only a unique eligible standard GSTIN, regardless of supplier name", () => {
    const both: Party = { ...supplier, id: "b", role: "both", taxId: " 29aaaaa0300l1z8 " };
    const customer: Party = { ...supplier, id: "c", role: "customer" };
    expect(matchCaptureSupplier([supplier], bill)).toBe("");
    expect(matchCaptureSupplier([customer], printed)).toBe("");
    expect(matchCaptureSupplier([customer, both], { ...printed, supplier: "Other" })).toBe("b");
    expect(matchCaptureSupplier([supplier, both], printed)).toBe("");
    for (const taxId of ["29AAAAA0300L1SM", "29AAAAA0300L1Z0"]) {
      const input = readCapture({ ...bill, supplierGstin: taxId });
      const party = { ...supplier, taxId };
      expect(matchCaptureSupplier([party], input)).toBe("");
      expect(() => draft(input, party)).toThrow(/GSTIN/);
    }
  });

  it("requires agreement with the selected contact without changing it", () => {
    for (const taxId of ["", "29ACGPI2251K1ZJ"]) {
      const party = { ...supplier, taxId };
      expect(() => draft(printed, party)).toThrow(/match/);
      expect(party.taxId).toBe(taxId);
    }
  });

  it("carries trimmed codes into the draft with integer paise and basis points", () => {
    const input = { ...printed, items: [{ ...line, hsn: " 0101 ", unit: " KGS " }] };
    expect(draft(input).items).toStrictEqual([
      { description: "Goods", quantity: 2, rate: 10025, taxBps: 1800, hsn: "0101", unit: "KGS" },
    ]);
    expect(() => draft({ ...input, total: "236.58" })).toThrow(/total/);
    expect(
      draft({ ...bill, supplierGstin: " ", items: [{ ...line, hsn: "", unit: " " }] }),
    ).toStrictEqual(draft(bill));
  });

  it("keeps OCR errors editable until drafting", () => {
    expect(draft({ ...bill, items: [{ ...line, unit: "kg" }] }).items[0]!.unit).toBe("kg");
    for (const row of [{ hsn: "01O1" }, { hsn: "01234" }]) {
      const input = readCapture({ ...bill, items: [{ ...line, ...row }] });
      expect(input.items[0]).toMatchObject(row);
      expect(() => draft(input)).toThrow(/line 1/);
    }
  });
});
