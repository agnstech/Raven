import { expect, it } from "vite-plus/test";
import { buckets2B, example2B, export2B, match2B, parse2B, template2B } from "./gstrMatch.ts";

const bill = {
  kind: "purchase",
  status: "issued",
  id: "b1",
  number: "PUR-001",
  reference: " a/01 ",
  party: { taxId: "27ABCDE1234F1Z5", name: "Demo Paper Co" },
  date: "2026-03-31",
  subtotal: 10000,
  tax: 1801,
  total: 11801,
  taxMode: "local",
} as const;
const row = "27abcde1234f1z5,Demo Paper Co,A/01,31-03-2026,118.01,100,0,9,9.01,0";
const statement = parse2B(template2B + "\n" + row);

it("reads a two-level B2B worksheet with titles, quoted names, currency and Indian grouping", () => {
  const report = parse2B(
    [
      "\uFEFFForm GSTR-2B",
      "GSTIN,27ABCDE9876F1Z5",
      "GSTIN of supplier,Trade/Legal name,Invoice details,,,,Taxable Value (₹),Tax Amount,,,,Supply Attract Reverse Charge",
      ",,Invoice number,Invoice type,Invoice Date,Invoice Value (₹),,Integrated Tax(₹),Central Tax(₹),State/UT Tax(₹),Cess(₹),",
      "1,2,3,4,5,6,7,8,9,10,11,12",
      '27ABCDE1234F1Z5,"Demo, ""West""\nCo",0001,Regular,29/02/2024,"₹1,18,000.01","1,00,000",0,9000,9000.01,0,No',
    ].join("\r\n"),
  );
  expect(report).toEqual([
    {
      line: 6,
      gstin: "27ABCDE1234F1Z5",
      supplier: 'Demo, "West"\nCo',
      reference: "0001",
      date: "2024-02-29",
      total: 11800001n,
      taxable: 10000000n,
      igst: 0n,
      cgst: 900000n,
      sgst: 900001n,
      cess: 0n,
    },
  ]);
});

it("rejects the whole file on malformed headers, unsupported rows, invalid dates or ambiguous money", () => {
  expect(() => parse2B(template2B.replace("State/UT tax", "Other") + "\n" + row)).toThrow(/SGST/);
  expect(() => parse2B(template2B + ",IGST\n" + row + ",0")).toThrow(/Duplicate/);
  expect(() => parse2B(template2B + ",Invoice type\n" + row + ",Credit note")).toThrow(/regular/);
  expect(() => parse2B(template2B + ",Reverse charge\n" + row + ",Yes")).toThrow(/reverse-charge/);
  expect(() => parse2B(template2B + ",Supply Attract Reverse Charge (Y/N)\n" + row + ",Y")).toThrow(
    /reverse-charge/,
  );
  expect(() => parse2B(template2B + ",RCM\n" + row + ",")).toThrow(/reverse-charge/);
  expect(() => parse2B(template2B + ",Invoice type\n" + row + ",")).toThrow(/regular/);
  for (const bad of [
    row.replace("31-03", "31-02"),
    row.replace("27abc", "ABC"),
    row.replace("A/01", ""),
    row.replace("A/01", "-"),
    row.replace("118.01", '"1,18.01"'),
    row.replace("118.01", "-118.01"),
    row.replace("118.01", "1e4"),
    row.replace("118.01", "118.011"),
    row.replace("9.01", ""),
    row + ",0",
    row + '"',
  ]) {
    expect(() => parse2B([template2B, row, bad].join("\n"))).toThrow(/(?:Line|line) 3/);
  }
});

it("checks the recipient above the table and on every row without confusing it with the supplier", () => {
  const first = "29ABCDE5678G1Z2";
  const other = "27ABCDE9876F1Z5";
  const csv = template2B + "\n" + row;
  expect(parse2B("GSTIN,," + first.toLowerCase() + "\n" + csv, first)).toHaveLength(1);
  expect(() => parse2B("GSTIN of recipient: " + other + "\n" + csv, first)).toThrow(
    /Recipient GSTIN/,
  );
  expect(() => parse2B("GSTIN," + first + "\n" + csv, "")).toThrow(/company GSTIN/);
  const mixed = [template2B + ",Recipient GSTIN", row + "," + first, row + "," + other].join("\n");
  expect(() => parse2B(mixed, first)).toThrow(/Line 3.*Recipient GSTIN/);
  expect(parse2B(csv, first)).toHaveLength(1);
});

it("flags identical figures when the saved recipient differs or the invoice postdates the selected month", () => {
  const frozen = { ...bill, company: { taxId: "29ABCDE5678G1Z2" } };
  const group = match2B([frozen], statement, "2026-03", "27ABCDE9876F1Z5")[0]!;
  expect(group.status).toBe("Check bill");
  expect(group.reason).toContain("recipient GSTIN");
  expect(match2B([frozen], statement, "2026-03", frozen.company.taxId)[0]?.status).toBe("Matched");
  expect(match2B([frozen], statement, "2026-02")[0]?.status).toBe("Mismatch");
});

it("uses the supplier reference and invoice FY, retaining late invoices and excluding unrelated months", () => {
  const april = { ...bill, date: "2026-04-01", id: "april" };
  const rows = match2B(
    [
      bill,
      april,
      { ...bill, id: "other", reference: "B/1" },
      { ...april, kind: "sale" },
      { ...april, status: "void" },
      { ...april, status: "draft" },
    ],
    statement,
    "2026-04",
  );
  expect(rows.map((g) => [g.fy, g.status, g.books[0]?.id])).toEqual([
    ["2026–27", "Only in books", "april"],
    ["2025–26", "Matched", "b1"],
  ]);
  for (const different of [
    { ...bill, reference: "A01" },
    { ...bill, reference: "A/1" },
    { ...bill, party: { ...bill.party, taxId: "29ABCDE5678G1Z2" } },
  ]) {
    expect(match2B([different], statement, "2026-03").map((g) => g.status)).toEqual([
      "Only in books",
      "Only in 2B",
    ]);
  }
});

it("never chooses between duplicate candidates or falls back to Raven bill numbers", () => {
  const second = { ...bill, id: "second", date: "2026-02-17" };
  const duplicate = match2B([bill, second], statement, "2026-03");
  expect(duplicate).toHaveLength(1);
  expect(duplicate[0]?.status).toBe("Duplicate");
  expect(duplicate[0]?.books).toHaveLength(2);
  const invalid = { ...bill, number: "A/01", reference: "" };
  expect(
    match2B([invalid, { ...invalid, id: "another" }], statement, "2026-03").map((g) => g.status),
  ).toEqual(["Only in 2B", "Check bill", "Check bill"]);
  expect(match2B([], [...statement, ...statement], "2026-03")[0]?.status).toBe("Duplicate");
});

it("checks the odd local paise, tax split, date, taxable value, total and unsupported tax", () => {
  const changed = {
    ...statement[0]!,
    date: "2026-03-30",
    total: 11802n,
    taxable: 10001n,
    cgst: 901n,
    sgst: 900n,
    cess: 1n,
  };
  const mismatch = match2B([bill], [changed], "2026-03")[0]!;
  expect(mismatch.status).toBe("Mismatch");
  expect(mismatch.differences).toEqual(["date", "total", "taxable", "cgst", "sgst", "cess"]);
  expect(match2B([{ ...bill, taxMode: "none" }], statement, "2026-03")[0]?.reason).toContain(
    "Unallocated",
  );
  const interstate = { ...statement[0]!, igst: 1801n, cgst: 0n, sgst: 0n, cess: null };
  expect(match2B([{ ...bill, taxMode: "interstate" }], [interstate], "2026-03")[0]?.status).toBe(
    "Matched",
  );
});

it("exports every source row in a duplicate group, quoting fields and neutralising spreadsheet formulas", () => {
  const rows = match2B(
    [{ ...bill, number: "-123" }],
    [
      { ...statement[0]!, supplier: "\u200B=SUM(1,2)" },
      { ...statement[0]!, supplier: 'Shop "Two"', line: 3 },
    ],
    "2026-03",
  );
  const csv = export2B(rows, "2026-03", "@Demo");
  expect(csv.split("\r\n")).toHaveLength(4);
  expect(csv).toContain('"\u0027@Demo"');
  expect(csv).toContain('"\u0027-123"');
  expect(csv).toContain('"\u0027\u200B=SUM(1,2)"');
  expect(csv).toContain('"Shop ""Two"""');
  expect(csv).toContain("118.01,100.00,0.00,9.00,9.01");
});

it("keeps the example company self-contained and shows every review outcome", () => {
  expect(example2B("2026-04").map((g) => g.status)).toEqual(buckets2B);
});
