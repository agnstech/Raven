import { describe, expect, it } from "vite-plus/test";
import { billSheetHeaders, captureFromSheet } from "./billSheet.ts";
import { readCapture } from "./purchaseCapture.ts";

describe("bill spreadsheet capture", () => {
  it("reads the template with sparse and repeated bill fields and keeps identifier zeros", () => {
    const rows = [
      billSheetHeaders,
      [
        "Pipe",
        "02",
        "₹1,200.50",
        "18%",
        "pcs",
        "0101",
        "Acme",
        "09AAAAA0300L1Z0",
        "00017",
        "2026-05-01",
        "2026-05-10",
        "2,863.18",
      ],
      ["Delivery", "1", "30", "0", "", "", "Acme", "", "00017", "", "", "2863.18"],
    ];
    const capture = captureFromSheet(rows);
    expect(readCapture(capture)).toEqual({
      supplier: "Acme",
      supplierGstin: "09AAAAA0300L1Z0",
      reference: "00017",
      date: "2026-05-01",
      dueDate: "2026-05-10",
      total: "2863.18",
      items: [
        {
          description: "Pipe",
          quantity: "02",
          rate: "1200.50",
          tax: "18",
          unit: "pcs",
          hsn: "0101",
        },
        { description: "Delivery", quantity: "1", rate: "30", tax: "0", unit: "", hsn: "" },
      ],
    });
  });

  it("reads labeled metadata above reordered columns and leaves optional values editable", () => {
    const capture = captureFromSheet([
      ["Tax invoice"],
      ["Vendor:", "", "Acme"],
      ["Invoice #:", "0007"],
      ["Invoice date", "2026-07-15"],
      [],
      [" Rate (₹) ", "SAC", "Item Description", "Quantity", "Vendor", "Line amount"],
      [".50", "001234", "Labor", "1.00", "Acme", ".50"],
      ["", "  "],
      ["25", "", "Freight", "2"],
    ]);
    expect(capture).toMatchObject({
      supplier: "Acme",
      supplierGstin: "",
      reference: "0007",
      date: "2026-07-15",
      dueDate: "",
      total: "",
      items: [
        { description: "Labor", quantity: "1.00", rate: "0.50", hsn: "001234", tax: "" },
        { description: "Freight", quantity: "2", rate: "25", tax: "" },
      ],
    });
  });

  it("rejects a second table, conflicting invoice details and duplicate columns", () => {
    const headers = ["Description", "Qty", "Rate", "Bill no"];
    expect(() => captureFromSheet([headers, ["Pipe", "1", "10", "01"], [], headers])).toThrow(
      /Row 4:.*second line table/,
    );
    expect(() =>
      captureFromSheet([headers, ["Pipe", "1", "10", "01"], ["Labor", "2", "10", "1"]]),
    ).toThrow(/Row 3:.*conflicting Bill number/);
    expect(() =>
      captureFromSheet([
        ["Supplier", "Acme"],
        [...headers, "Supplier"],
        ["Pipe", "1", "10", "", "Other"],
      ]),
    ).toThrow(/Row 3:.*conflicting Supplier/);
    expect(() => captureFromSheet([[...headers, "Invoice #"]])).toThrow(
      /Row 1:.*Bill number column/,
    );
  });

  it.each([
    ["missing description", ["", "1", "10"], /Description/],
    ["fractional qty", ["Pipe", "0.5", "10"], /whole Qty/],
    ["missing rate", ["Pipe", "1", ""], /Rate/],
    ["invalid GST", ["Pipe", "1", "10", "101%"], /GST/],
    ["subtotal footer", ["Grand Total", "", "10"], /Qty/],
    ["date with ambiguous order", ["Pipe", "1", "10", "", "03/04/2026"], /dates/],
    ["values beyond the header", ["Pipe", "1", "10", "", "", "extra"], /beyond/],
  ] as const)("reports the row for %s", (_, invalid, message) => {
    const headers = ["Description", "Qty", "Rate", "GST %", "Bill date"];
    expect(() => captureFromSheet([[], headers, ["Bolts", "1", "10"], [], [...invalid]])).toThrow(
      new RegExp(`Row 5:.*${message.source}`),
    );
  });

  it("requires a header and one to fifty item rows", () => {
    const headers = ["Description", "Qty", "Rate"];
    expect(() => captureFromSheet([["Single bill"]])).toThrow(/header/);
    expect(() => captureFromSheet([["Description", "Qty", "Rate ($)"]])).toThrow(/header/);
    expect(() => captureFromSheet([headers, []])).toThrow(/Row 1:.*at least one/);
    const lines = Array.from({ length: 50 }, () => ["Fastener", "1", "2"]);
    expect(captureFromSheet([headers, ...lines]).items).toHaveLength(50);
    expect(() => captureFromSheet([headers, ...lines, ["Washers", "1", "2"]])).toThrow(
      /Row 52:.*50 lines/,
    );
  });
});
