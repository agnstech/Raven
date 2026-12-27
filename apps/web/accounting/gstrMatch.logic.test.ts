import { expect, it } from "vite-plus/test";
import {
  buckets2B,
  example2B,
  export2B,
  filter2B,
  match2B,
  openSuppliers2B,
  supplierCsv2B,
  parse2B,
  reviewOptions2B,
  reviewStatus2B,
  template2B,
  totals2B,
  type Decisions2B,
} from "./gstrMatch.ts";

const bill = {
  kind: "purchase",
  status: "issued",
  id: "b1",
  number: "PUR-001",
  reference: " a/01 ",
  party: { taxId: "27ABCCE1234F1Z2", name: "Demo Paper Co" },
  company: { taxId: "27ABCCE9876F1Z6" },
  date: "2026-03-31",
  subtotal: 10000,
  tax: 1801,
  total: 11801,
  taxMode: "local",
} as const;
const row = "27abcce1234f1z2,Demo Paper Co,A/01,31-03-2026,118.01,100,0,9,9.01,0";
const statement = parse2B(template2B + "\n" + row);

it("reads a two-level B2B worksheet with titles, quoted names, currency and Indian grouping", () => {
  const report = parse2B(
    [
      "\uFEFFForm GSTR-2B",
      "GSTIN,27ABCCE9876F1Z6",
      "GSTIN of supplier,Trade/Legal name,Invoice details,,,,Taxable Value (₹),Tax Amount,,,,Supply Attract Reverse Charge",
      ",,Invoice number,Invoice type,Invoice Date,Invoice Value (₹),,Integrated Tax(₹),Central Tax(₹),State/UT Tax(₹),Cess(₹),",
      "1,2,3,4,5,6,7,8,9,10,11,12",
      '27ABCCE1234F1Z2,"Demo, ""West""\nCo",0001,Regular,29/02/2024,"₹1,18,000.01","1,00,000",0,9000,9000.01,0,No',
    ].join("\r\n"),
  );
  expect(report).toEqual([
    {
      line: 6,
      gstin: "27ABCCE1234F1Z2",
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
  const first = "29ABCCE5678G1Z8";
  const other = "27ABCCE9876F1Z6";
  const csv = template2B + "\n" + row;
  expect(parse2B("GSTIN,," + first.toLowerCase() + "\n" + csv, first)).toHaveLength(1);
  expect(() => parse2B("GSTIN of recipient: " + other + "\n" + csv, first)).toThrow(
    /Recipient GSTIN/,
  );
  expect(() => parse2B("GSTIN," + first + "\n" + csv, "")).toThrow(/company GSTIN/);
  const mixed = [template2B + ",Recipient GSTIN", row + "," + first, row + "," + other].join("\n");
  expect(() => parse2B(mixed, first)).toThrow(/Line 3.*Recipient GSTIN/);
  expect(parse2B(csv, first)).toHaveLength(1);
  expect(() => parse2B(csv.replace("1z2,", "1z3,"), first)).toThrow(
    /Line 2.*Supplier GSTIN.*check(sum| digit)/i,
  );
  expect(() => parse2B(csv.replace("27abcce1234f1z2", "00ABCCE1234F1ZI"), first)).toThrow(
    /Line 2.*Supplier GSTIN.*state code/i,
  );
  expect(() => parse2B("GSTIN,29ABCCE5678G1Z9\n" + csv)).toThrow(
    /Line 1.*Recipient GSTIN.*check(sum| digit)/i,
  );
  expect(() => parse2B("GSTIN," + first + "\n" + csv, "27ABCCE9876F1Z7")).toThrow(
    /company GSTIN.*checksum/i,
  );
  expect(parse2B(csv, "")).toHaveLength(1);
});

it("keeps invalid saved GSTINs and tax mode conflicts open despite agreeing figures", () => {
  const badId = "27ABCCE9876F1Z7";
  const bills = [
    { ...bill, company: { taxId: badId } },
    { ...bill, company: { taxId: "99ABCCE1234F1ZR" } },
    { ...bill, company: { taxId: "" } },
    { ...bill, placeOfSupply: "27 Karnataka" },
    { ...bill, placeOfSupply: "Karnataka" },
  ];
  for (const candidate of bills) {
    const group = match2B([candidate], statement, "2026-03")[0]!;
    expect(group.status).toBe("Check bill");
    expect(reviewOptions2B(group)).not.toContain("Reviewed");
    expect(totals2B([group])).toMatchObject({ difference: 0n, taxDifference: 0n });
    expect(export2B([group], "2026-03", "Demo")).toContain(group.reason);
  }
  expect(match2B([bill], statement, "2026-03", badId)[0]?.status).toBe("Check bill");
  const supplier = { ...bill, party: { ...bill.party, taxId: badId } };
  const groups = match2B([supplier], [{ ...statement[0]!, gstin: badId }], "2026-03");
  expect(groups.map((g) => g.status)).toEqual(["Only in 2B", "Check bill"]);
  expect(groups[1]?.reason).toMatch(/Supplier GSTIN.*check(sum| digit)/i);
});

it("flags identical figures when the saved recipient differs or the invoice postdates the selected month", () => {
  const frozen = { ...bill, company: { taxId: "29ABCCE5678G1Z8" } };
  const group = match2B([frozen], statement, "2026-03", "27ABCCE9876F1Z6")[0]!;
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
    { ...bill, party: { ...bill.party, taxId: "29ABCCE5678G1Z8" } },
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

it("combines review, result and search filters while counting all discrepancies separately from matches", () => {
  const groups = example2B("2026-04");
  const mismatch = groups[0]!;
  const duplicate = groups[3]!;
  const decisions: Decisions2B = new Map([
    [mismatch.key, { status: "Reviewed", books: mismatch.books }],
    [duplicate.key, { status: "Follow up", books: duplicate.books }],
  ]);
  const result = filter2B(groups, decisions, "Duplicate", "Follow up", "  demo-4 ");
  expect(result.visible).toEqual([duplicate]);
  expect(result.counts.get("All")).toBe(6);
  expect(result.counts.get("To review")).toBe(3);
  expect(result.counts.get("Reviewed")).toBe(1);
  expect(result.counts.get("Follow up")).toBe(1);
  expect(result.counts.get("Matched")).toBe(1);
  expect(result.totals).toEqual({
    books: 118000n,
    statement: 236000n,
    difference: -118000n,
    booksTax: 18000n,
    statementTax: 36000n,
    taxDifference: -18000n,
  });
  expect(filter2B(groups, decisions, "Mismatch", "Follow up", "").visible).toEqual([]);
  expect(filter2B(groups, decisions, "All", "Reviewed", "tools").visible).toEqual([]);
  expect(filter2B(groups, decisions, "All", "Reviewed", "paper").visible).toEqual([mismatch]);
  expect(filter2B(groups, new Map(), "All", "To review", "").visible).toEqual(groups.slice(0, 5));
});

it("reopens a discrepancy when its bill changes or another candidate appears under the same key", () => {
  const original = { ...bill, total: 11900 };
  const group = match2B([original], statement, "2026-03")[0]!;
  const decisions: Decisions2B = new Map([[group.key, { status: "Reviewed", books: group.books }]]);
  const review = (bills: Parameters<typeof match2B>[0]) =>
    reviewStatus2B(match2B(bills, statement, "2026-03")[0]!, decisions);
  expect(review([{ ...original }])).toBe("Reviewed");
  expect(review([{ ...original, total: 11901 }])).toBe("To review");
  expect(review([original, { ...original, id: "other" }])).toBe("To review");
  expect(review([])).toBe("To review");
  expect(review([bill])).toBeNull();
});

it("keeps ambiguous groups open in filters and CSV even when both totals balance", () => {
  const duplicate = match2B(
    [bill, { ...bill, id: "second", number: "PUR-002" }],
    [...statement, { ...statement[0]!, line: 3 }],
    "2026-03",
  )[0]!;
  const wrongRecipient = match2B(
    [{ ...bill, company: { taxId: "29ABCCE5678G1Z8" } }],
    statement,
    "2026-03",
    "27ABCCE9876F1Z6",
  )[0]!;
  for (const group of [duplicate, wrongRecipient]) {
    expect(reviewOptions2B(group)).toEqual(["To review", "Follow up"]);
    const decisions: Decisions2B = new Map([
      [group.key, { status: "Reviewed", books: group.books }],
    ]);
    const result = filter2B([group], decisions, "All", "To review", "");
    expect(result.visible).toEqual([group]);
    expect(result.totals.difference).toBe(0n);
    expect(result.totals.taxDifference).toBe(0n);
    expect(result.counts.has("Reviewed")).toBe(false);
    const rows = export2B(result.visible, "2026-03", "Demo", decisions).split("\r\n").slice(1);
    expect(rows).toHaveLength(group.books.length + group.statement.length);
    for (const line of rows) {
      expect(line).toContain('"' + group.status + '"');
      expect(line).toContain('"To review"');
    }
  }
});

it("sums exact tax including unallocated book tax and optional cess across all source rows", () => {
  const groups = match2B(
    [{ ...bill, taxMode: "none" }],
    [
      { ...statement[0]!, cess: 3n },
      { ...statement[0]!, reference: "B", cess: null, total: 9007199254740991n },
    ],
    "2026-03",
  );
  expect(totals2B(groups)).toEqual({
    books: 11801n,
    statement: 9007199254752792n,
    difference: -9007199254740991n,
    booksTax: 1801n,
    statementTax: 3605n,
    taxDifference: -1804n,
  });
});

it("exports the review and suggested check on each row but signed differences only once per group", () => {
  const groups = match2B([bill], [...statement, { ...statement[0]!, line: 3 }], "2026-03");
  const group = groups[0]!;
  const decisions: Decisions2B = new Map([
    [group.key, { status: "Follow up", books: group.books }],
  ]);
  const [header, ...rows] = export2B(groups, "2026-03", "Demo", decisions).split("\r\n");
  expect(header).toContain('"Review status","Suggested check"');
  expect(rows).toHaveLength(3);
  for (const line of rows) expect(line).toContain('"Follow up","Check each source row');
  expect(rows[0]).toMatch(/,-118\.01,-18\.01$/);
  for (const line of rows.slice(1)) expect(line).toMatch(/,"",""$/);
});

it("suggests a reference check without merging reviews, totals or exported rows", () => {
  const groups = match2B([{ ...bill, reference: "A-01" }], statement, "2026-03");
  expect(groups.map((group) => group.status)).toEqual(["Only in books", "Only in 2B"]);
  const [books, portal] = groups;
  expect(books!.candidate).toBe(statement[0]);
  expect(portal!.candidate).toBe(books!.books[0]);
  expect(totals2B(groups)).toMatchObject({ books: 11801n, statement: 11801n });
  const decisions: Decisions2B = new Map([
    [books!.key, { status: "Reviewed", books: books!.books }],
  ]);
  expect(reviewStatus2B(portal!, decisions)).toBe("To review");
  const csv = export2B(groups, "2026-03", "Demo", decisions);
  expect(csv.split("\r\n")).toHaveLength(3);
  expect(csv).toContain("2B line 2 (A/01)");
  expect(csv).toContain("bill PUR-001 (A-01)");
});

it("withholds a seemingly unique hint when a duplicate group has competing rows", () => {
  const purchase = { ...bill, reference: "A-01" };
  const other = { ...statement[0]!, reference: "A02", line: 3 };
  const duplicate = { ...bill, reference: "A02", id: "b2" };
  for (const groups of [
    match2B([purchase], [...statement, other, { ...other, line: 4 }], "2026-03"),
    match2B([purchase, duplicate, { ...duplicate, id: "b3" }], statement, "2026-03"),
  ]) {
    expect(groups.map((group) => group.status)).toEqual([
      "Only in books",
      "Only in 2B",
      "Duplicate",
    ]);
    expect(groups.some((group) => group.candidate)).toBe(false);
  }
});

it("withholds reference hints for ambiguous or differing documents", () => {
  const purchase = { ...bill, reference: "A-01" };
  const other = { ...statement[0]!, reference: "A02", line: 3 };
  for (const rows of [
    [...statement, other],
    [{ ...other, date: "2026-03-30" }],
    [{ ...other, cgst: 901n, sgst: 900n }],
    [{ ...other, gstin: "29ABCCE5678G1Z8" }],
    [{ ...other, cess: 1n }],
    [other, other],
  ]) {
    expect(match2B([purchase], rows, "2026-03").some((group) => group.candidate)).toBe(false);
  }
});

it("scopes follow-up to open groups for one exact GSTIN and omits private fields", () => {
  const id = bill.party.taxId;
  const group = match2B([bill], [], "2026-03")[0]!;
  const other = match2B(
    [{ ...bill, party: { ...bill.party, taxId: bill.company.taxId } }],
    [],
    "2026-03",
  )[0]!;
  const reviewed = { ...group, key: "closed", status: "Only in books" as const };
  const decisions: Decisions2B = new Map([
    [reviewed.key, { status: "Reviewed", books: reviewed.books }],
    [group.key, { status: "Follow up", books: group.books }],
  ]);
  const groups = [
    group,
    other,
    reviewed,
    { ...group, status: "Matched" as const },
    { ...group, books: [...group.books, ...other.books] },
  ];
  expect(openSuppliers2B(groups, decisions).get(id)?.issues).toEqual([group]);
  const csv = supplierCsv2B(groups, decisions, id, "2026-03", "=buyer")!;
  expect(csv.split("\r\n")).toHaveLength(2);
  expect(csv).toContain("'=buyer");
  expect(csv).toContain(id);
  for (const value of [
    bill.company.taxId,
    bill.number,
    group.reason,
    "Follow up",
    "Reviewed",
    bill.party.name,
  ])
    expect(csv).not.toContain(value);
  expect(supplierCsv2B(groups, decisions, id.slice(0, 10), "2026-03", "Buyer")).toBeNull();
});

it("keeps duplicate source rows and neutralizes spreadsheet formulas in references", () => {
  const doc = { ...statement[0]!, reference: "  =1+1" };
  const groups = match2B([], [doc, { ...doc, line: 42 }], "2026-03");
  const csv = supplierCsv2B(groups, new Map(), bill.party.taxId, "2026-03", "Buyer")!;
  expect(csv.split("\r\n")).toHaveLength(3);
  expect(csv.match(/'  =1\+1/g)).toHaveLength(2);
  expect(csv).not.toContain("CSV line");
});
