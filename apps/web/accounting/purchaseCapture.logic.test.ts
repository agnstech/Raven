import { describe, expect, it } from "vite-plus/test";
import { emptyDetails, type Party } from "./books.ts";
import {
  captureDraft,
  checkedCaptureDraft,
  suggestedBillMode,
  checkPrintedGst,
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
  return captureDraft({ parties: [party], invoices: [], stockItems: [] }, input, party.id, "local");
}

describe("purchase capture", () => {
  it("only prepares a spreadsheet automatically with one exact supplier, printed tax and balanced totals", () => {
    const books = { parties: [supplier], invoices: [], stockItems: [] };
    const local = { ...printed, cgst: "18.04", sgst: "18.05" };
    expect(checkedCaptureDraft(books, local)).toEqual(draft(local));
    expect(checkedCaptureDraft(books, { ...printed, igst: "36.09" }).taxMode).toBe("interstate");
    expect(suggestedBillMode({ ...printed, cgst: "0", sgst: "0", igst: "0" })).toBe("");
    for (const patch of [
      { supplier: "Different" },
      { supplierGstin: "" },
      { reference: "" },
      { date: "" },
      { dueDate: "" },
      { total: "236.60" },
      { cgst: "18.05" },
      { sgst: "" },
      { igst: "36.09" },
    ])
      expect(() => checkedCaptureDraft(books, { ...local, ...patch })).toThrow();
    expect(() =>
      checkedCaptureDraft({ ...books, parties: [supplier, { ...supplier, id: "other" }] }, local),
    ).toThrow();
  });
  it("checks each printed amount even when the grand total and combined GST agree", () => {
    const local = { ...printed, cgst: "18.04", sgst: "18.05", igst: "0" };
    const interstate = { ...printed, cgst: "0", sgst: "", igst: "36.09" };
    expect(draft(local)).toEqual(draft(printed));
    expect(draft({ ...printed, sgst: "18.05" })).toEqual(draft(printed));
    expect(() => draft({ ...local, cgst: "18.05", sgst: "18.04" })).toThrow(/Printed CGST/);
    expect(() => draft({ ...local, sgst: "0" })).toThrow(/Printed SGST/);
    expect(() => draft({ ...printed, igst: "36.09" })).toThrow(/Printed IGST/);
    const books = { parties: [supplier], invoices: [], stockItems: [] };
    expect(captureDraft(books, interstate, supplier.id, "interstate").taxMode).toBe("interstate");
    expect(() => captureDraft(books, local, supplier.id, "interstate")).toThrow(/Printed CGST/);
    expect(
      checkPrintedGst(local, "", 3609).every((row) => !row.error && row.expected === undefined),
    ).toBe(true);
    expect(checkPrintedGst({ ...local, igst: "12." }, "local", 3609)[2]?.error).toMatch(
      /printed IGST/,
    );
    expect(() => draft({ ...local, cgst: "99999999999999999999" })).toThrow(/printed CGST/);
    const exempt = {
      ...bill,
      total: "200.5",
      cgst: "0",
      sgst: "",
      igst: "0.00",
      items: [{ ...line, tax: "0" }],
    };
    expect(captureDraft(books, exempt, supplier.id, "none").items[0]?.taxBps).toBe(0);
  });

  it("links only reviewed lines and preserves the supplier's amounts and classification", () => {
    const stock = {
      id: "green",
      sku: "TEA",
      name: "Tea",
      unit: "BOX",
      hsn: "0902",
      openingQty: 0,
      reorderLevel: 0,
      rate: 30000,
      taxBps: 500,
    };
    const books = { parties: [supplier], invoices: [], stockItems: [stock] };
    const input = {
      ...bill,
      total: "473.18",
      items: [line, { ...line, hsn: "090210", unit: "box" }],
    };
    const link = (ids: string[]) => captureDraft(books, input, supplier.id, "local", ids);
    expect(link(["", stock.id]).items).toStrictEqual([
      draft(bill).items[0],
      { ...draft(bill).items[0], itemId: stock.id, hsn: "090210", unit: "BOX" },
    ]);
    expect(link([stock.id, ""]).items[0]?.unit).toBe("BOX");
    expect(() => link(["", "other"])).toThrow(/line 2/);
    expect(() => link([stock.id])).toThrow(/stock links/);
    input.items[1] = { ...line, unit: "kg", hsn: "090210" };
    expect(() => link(["", stock.id])).toThrow(/line 2.*BOX/);
    expect(link(["", ""]).items[1]?.unit).toBe("kg");
  });

  it("keeps the legacy shape and rejects unexpected or mistyped response fields", () => {
    expect(readCapture(bill)).toStrictEqual(bill);
    for (const value of [
      { ...bill, partyId: "s" },
      { ...bill, supplierGstin: null },
      { ...bill, cgst: 10 },
      { ...bill, sgst: "18%" },
      { ...bill, igst: "-20" },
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
