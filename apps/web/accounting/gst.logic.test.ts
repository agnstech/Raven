import { expect, it } from "vite-plus/test";
import type { Advance } from "./advances.ts";
import { defaultTemplate, emptyDetails, type Invoice, type Posting } from "./books.ts";
import { filterGst, gstAdvanceCsv, gstCheckCounts, gstCsv, gstReport } from "./gst.ts";
import {
  codeSources,
  gstWorkpapers,
  gstr1Csv,
  gstr3bCsv,
  hsnCsv,
  sectionEntries,
} from "./gstWorkpapers.ts";
import type { Note } from "./notes.ts";

const invoice: Invoice = {
  id: "i",
  number: "INV-1",
  date: "2026-03-31",
  dueDate: "2026-04-30",
  status: "issued",
  kind: "sale",
  paid: 0,
  credited: 27,
  reference: "PO1",
  notes: "",
  partyId: "p",
  party: {
    ...emptyDetails,
    id: "p",
    name: "Shop",
    role: "both",
    taxId: "27ABCCE1234F1Z2",
    address: "1 Example Road",
  },
  company: {
    ...emptyDetails,
    id: "c",
    prefix: "INV",
    name: "Co",
    address: "2 Example Road",
    taxId: "27ABCCE9876F1Z6",
    template: defaultTemplate,
  },
  taxMode: "local",
  placeOfSupply: "27 Maharashtra",
  items: [{ description: "Parts", hsn: "8708", rate: 13, quantity: 3, taxBps: 500 }],
  subtotal: 39,
  tax: 2,
  total: 41,
};
const note: Note = {
  id: "cn",
  kind: "credit",
  number: "CN1",
  invoiceId: "i",
  date: "2026-04-01",
  subtotal: 13,
  tax: 1,
  total: 14,
  reversed: false,
  reason: "Return",
  lines: [{ index: 0, quantity: 1, subtotal: 13, tax: 1 }],
};
function post(doc: Invoice, adjustment?: Note): Posting[] {
  const source = adjustment ?? doc;
  const sale = doc.kind === "sale";
  const credit = sale !== !!adjustment;
  return [source.subtotal, source.tax].map((amount, i) => ({
    invoiceId: doc.id,
    partyId: doc.partyId,
    groupId: adjustment?.id ?? "group-" + doc.id,
    date: source.date,
    memo: "",
    id: source.id + "-" + i,
    account: sale ? (i ? "Output tax" : "Sales") : i ? "Input tax" : "Purchases",
    credit: credit ? amount : 0,
    debit: credit ? 0 : amount,
  }));
}

it("holds both duplicate sales across posting months only within one registration and issue year", () => {
  const earlier = { ...invoice, id: "earlier", date: "2025-04-01", number: "inv-1" };
  const next = { ...invoice, id: "next", date: "2026-04-01" };
  const other = {
    ...invoice,
    id: "other",
    company: { ...invoice.company, taxId: invoice.party.taxId },
  };
  const purchase: Invoice = { ...invoice, id: "purchase", kind: "purchase" };
  const invoices = [invoice, earlier, next, other, purchase];
  const books = {
    invoices,
    notes: [{ ...note, number: invoice.number }],
    postings: [...invoices.flatMap((i) => post(i)), ...post(invoice, note)],
  };
  const duplicates = filterGst(gstReport(books).rows, "", "Document", "");
  expect(duplicates.map((r) => r.doc.id)).toEqual(["i", "earlier"]);
  const secondNote = { ...note, id: "another-note", number: invoice.number, date: "2026-05-01" };
  const notes = [...books.notes, secondNote];
  expect(
    filterGst(gstReport({ ...books, notes }, "2026-04").rows, "", "Document", "").map(
      (r) => r.doc.id,
    ),
  ).toEqual([note.id]);
  expect(
    filterGst(
      gstReport({ ...books, notes: [...books.notes, { ...secondNote, reversed: true }] }, "2026-04")
        .rows,
      "",
      "Document",
      "",
    ),
  ).toEqual([]);
  for (const month of ["2025-04", "2026-03"]) {
    const papers = gstWorkpapers(gstReport(books, month), invoice.company.taxId);
    expect(papers.salesGap).toBe(false);
    expect(papers.gstr1[0]?.count).toBe(0);
    expect(gstr1Csv(papers)).toContain("Duplicate invoice number");
  }
});

it("isolates invalid lines while preserving recorded totals and filtering address gaps", () => {
  const broken = {
    ...invoice,
    id: "broken",
    number: "INV-2",
    items: [{ ...invoice.items[0]!, quantity: -1 }],
    party: { ...invoice.party, address: "" },
  };
  const report = gstReport({
    invoices: [invoice, broken],
    notes: [],
    postings: [...post(invoice), ...post(broken)],
  });
  expect(report.sale.tax).toBe(4n);
  const gaps = filterGst(report.rows, "", "Address", "");
  expect(gaps).toHaveLength(1);
  expect(gaps[0]?.flags.map((f) => f.check)).toEqual(["Address", "Tax"]);
  expect(gaps[0]?.lines[0]?.tax).toBeNull();
});

it("keeps paise exact above the safe aggregate range and retains no-tax bills", () => {
  const bill: Invoice = {
    ...invoice,
    kind: "purchase",
    taxMode: "none",
    subtotal: Number.MAX_SAFE_INTEGER,
    total: Number.MAX_SAFE_INTEGER,
    tax: 0,
    credited: 0,
    items: [{ ...invoice.items[0]!, quantity: 1, rate: Number.MAX_SAFE_INTEGER, taxBps: 0 }],
  };
  const invoices = [bill, { ...bill, id: "b" }, { ...bill, id: "c" }];
  const report = gstReport({
    invoices,
    notes: [],
    postings: invoices.flatMap((i) => post(i).slice(0, 1)),
  });
  expect(report.purchase.subtotal).toBe(27021597764222973n);
  expect(report.purchase.ledgerBase).toBe(report.purchase.subtotal);
  expect(report.rows.flatMap((r) => r.flags)).toEqual([]);
  expect(gstCsv(report.rows)).toContain('"90071992547409.91"');
});

it("keeps issue and return periods independent and respects frozen rounding on later returns", () => {
  const second = {
    ...note,
    id: "cn2",
    number: "CN2",
    tax: 0,
    total: 13,
    lines: [{ ...note.lines[0]!, tax: 0 }],
  };
  const books = {
    invoices: [invoice],
    notes: [note, second],
    postings: [...post(invoice), ...post(invoice, note), ...post(invoice, second)],
  };
  expect(gstReport(books, "2026-03").sale).toMatchObject({
    count: 1,
    tax: 2n,
    cgst: 1n,
    sgst: 1n,
    subtotal: 39n,
  });
  const april = gstReport(books, "2026-04");
  expect(april.sale).toMatchObject({
    count: 2,
    notes: 2,
    subtotal: -26n,
    tax: -1n,
    cgst: 0n,
    sgst: -1n,
    ledgerTax: -1n,
  });
  expect(april.rows.flatMap((r) => r.flags)).toEqual([]);
  expect(april.months).toEqual(["2026-04", "2026-03"]);
  expect(gstReport(books).sale.tax).toBe(1n);
  const papers = gstWorkpapers(april, invoice.company.taxId);
  expect(papers.gstr1[1]).toMatchObject({ count: 2, subtotal: -26n, tax: -1n });
  expect(papers.gstr3b[0]).toMatchObject({ count: 2, cgst: 0n, sgst: -1n });
  expect(papers.negativeOutward).toBe(true);
  expect(gstr3bCsv(papers)).toContain("Negative outward amounts");
  expect(papers.breakdown).toEqual([{ hsn: "8708", rate: 500, subtotal: -26n, tax: -1n }]);
  expect(codeSources(papers, papers.breakdown[0]!)).toMatchObject([
    { count: 1, subtotal: -13n, tax: -1n },
    { count: 1, subtotal: -13n, tax: 0n },
  ]);
  expect(sectionEntries(papers, papers.gstr3b[0]!)).toHaveLength(2);
  expect(hsnCsv(papers, papers.breakdown)).toContain('"8708","5","-0.26","-0.01"');
  expect(gstr1Csv(papers)).toContain('"CN1","2026-04-01","INV-1"');
  expect(gstr3bCsv(papers)).toContain('"2","-0.26","0.00","0.00","-0.01","0.00","-0.01"');
  expect(() => gstWorkpapers(gstReport(books), invoice.company.taxId)).toThrow("posting month");
});

it("keeps purchase debit notes on the input side and ignores settlement, drafts, voids and reversed notes", () => {
  const bill: Invoice = {
    ...invoice,
    id: "b",
    kind: "purchase",
    taxMode: "interstate",
    placeOfSupply: "29",
  };
  const debit: Note = { ...note, id: "dn", invoiceId: "b", kind: "debit" };
  const cancelled = post(invoice, note);
  const result = gstReport({
    invoices: [
      bill,
      { ...invoice, paid: 41 },
      { ...invoice, id: "d", status: "draft" },
      { ...invoice, id: "v", status: "void" },
    ],
    notes: [debit, { ...note, reversed: true }],
    postings: [
      ...post(bill),
      ...post(bill, debit),
      ...post(invoice),
      ...cancelled,
      ...cancelled.map((p) => ({ ...p, groupId: "reverse", credit: p.debit, debit: 0 })),
      { ...post(invoice)[0]!, account: "Bank", date: "2026-05-01" },
    ],
  });
  expect(result.sale).toMatchObject({ count: 1, ledgerTax: 2n, tax: 2n });
  expect(result.purchase).toMatchObject({ count: 2, ledgerTax: 1n, igst: 1n, tax: 1n });
  expect(result.rows.map((r) => r.type)).toEqual(["Debit note", "Bill", "Invoice"]);
  expect(result.months).not.toContain("2026-05");
});

it("reviews advances by movement month without netting customer and supplier activity into GST", () => {
  const customer: Advance = {
    id: "receipt",
    partyId: invoice.partyId,
    kind: "sale",
    date: "2026-02-28",
    reference: "=deposit",
    method: "bank",
    amount: 100,
    events: [
      {
        type: "apply",
        id: "a",
        date: invoice.date,
        amount: 14,
        reference: "",
        invoiceId: invoice.id,
      },
      {
        type: "refund",
        id: "r",
        date: "2026-03-01",
        amount: 86,
        reference: "@refund",
        method: "cash",
      },
      {
        type: "refund",
        id: "x",
        date: "2026-04-01",
        amount: 1,
        reference: "",
        method: "bank",
        reversed: true,
      },
    ],
  };
  const supplier: Advance = {
    ...customer,
    kind: "purchase",
    id: "payment",
    date: invoice.date,
    reference: "vendor",
    events: [],
  };
  const docs = {
    invoices: [invoice],
    notes: [],
    postings: post(invoice),
    parties: [invoice.party],
  };
  const books = {
    ...docs,
    advances: [
      customer,
      supplier,
      { ...supplier, id: "cancelled", date: "2026-01-01", reversed: true },
    ],
  };
  const feb = gstReport(books, "2026-02");
  expect(feb.months).toEqual(["2026-03", "2026-02"]);
  expect(feb.rows).toHaveLength(0);
  expect(feb.advances[0]).toMatchObject({ funded: 100n, applied: 0n, refunded: 0n });
  expect(gstAdvanceCsv(feb, invoice.company.taxId).split("\r\n")).toHaveLength(2);
  const march = gstReport(books, "2026-03");
  expect(march.advances).toMatchObject([
    { side: "Customer", funded: 0n, applied: 14n, refunded: 86n },
    { side: "Supplier", funded: 100n, applied: 0n, refunded: 0n },
  ]);
  const csv = gstAdvanceCsv(march, invoice.company.taxId);
  expect(csv.split("\r\n")).toHaveLength(4);
  expect(csv).toContain('"2026-02-28","\'=deposit","a","2026-03-31","Applied","0.14"');
  expect(csv).toContain('"INV-1","2026-03-31"');
  expect(csv).toContain('"Refunded","0.86","cash","\'@refund"');
  expect(csv).toContain('"Supplier","Shop"');
  expect(csv).toContain('"Paid","1.00"');
  expect(() => gstAdvanceCsv(gstReport(books), invoice.company.taxId)).toThrow("posting month");
  const before = gstWorkpapers(gstReport(docs, march.month), invoice.company.taxId);
  const after = gstWorkpapers(march, invoice.company.taxId);
  expect(gstr1Csv(after)).toEqual(gstr1Csv(before));
  expect(gstr3bCsv(after)).toEqual(gstr3bCsv(before));
});

it("uses posting dates and exposes differences even for tax with no matching source", () => {
  const postings = post(invoice).map((p) => ({ ...p, date: "2026-04-02" }));
  postings.push({ ...postings[1]!, invoiceId: "orphan", groupId: "other" });
  const books = { invoices: [invoice], notes: [], postings };
  expect(gstReport(books, "2026-03").rows).toHaveLength(0);
  const report = gstReport(books, "2026-04");
  expect(report.sale).toMatchObject({ tax: 2n, ledgerTax: 4n });
  expect(report.rows[0]?.flags[0]?.check).toBe("Posting");
  expect(gstCsv(report.rows)).toContain('"2026-04-02","2026-03-31"');
  const papers = gstWorkpapers(report, invoice.company.taxId);
  expect(papers.salesGap).toBe(true);
  expect(papers.gstr1[2]).toMatchObject({ count: 1, tax: 2n });
  expect(gstr3bCsv(papers)).toContain("Register differs from ledger");
  expect(gstr1Csv(papers)).toContain("Sales differ from ledger");
  const unmatched = gstWorkpapers(
    gstReport({ ...books, invoices: [] }, "2026-04"),
    invoice.company.taxId,
  );
  expect(unmatched.salesGap).toBe(true);
  expect(unmatched.gstr3b[0]).toMatchObject({ count: 0, tax: 0n });
  expect(gstr3bCsv(unmatched)).toContain("Register differs from ledger");
});

it("leaves legacy or contradictory tax unallocated and flags incomplete snapshots", () => {
  const { taxMode: _mode, ...legacy } = invoice;
  const bad = {
    ...legacy,
    party: { ...invoice.party, taxId: "" },
    placeOfSupply: "",
    items: [{ ...invoice.items[0]!, hsn: "" }],
  };
  const result = gstReport({
    invoices: [bad, { ...invoice, id: "bad", number: "INV-2", taxMode: "none", total: 30 }],
    notes: [],
    postings: [],
  });
  expect(result.sale).toMatchObject({ unallocated: 4n, cgst: 0n, sgst: 0n, igst: 0n });
  expect(result.rows[0]?.flags.map((f) => f.check)).toEqual([
    "GSTIN",
    "Place of supply",
    "Tax",
    "HSN / SAC",
    "Posting",
  ]);
  expect(filterGst(result.rows, "sale", "GSTIN", "shop")).toHaveLength(1);
  expect(result.rows[1]?.flags.filter((f) => f.check === "Tax")).toHaveLength(2);
  const checks = gstCheckCounts(result.rows);
  expect(checks.get("any")).toBe(2);
  expect(checks.get("Tax")).toBe(2);
  for (const [key, count] of checks) {
    expect(filterGst(result.rows, "", key, "")).toHaveLength(count);
  }
});

it("holds saved GSTIN and state errors without rewriting booked tax or historical IDs", () => {
  const invoices = [
    { ...invoice, party: { ...invoice.party, taxId: "27ABCCE1234F1Z3" } },
    { ...invoice, id: "company", company: { ...invoice.company, taxId: "27ABCCE9876F1Z7" } },
    { ...invoice, id: "historical", party: { ...invoice.party, taxId: "25ABCCE1234F1Z6" } },
    { ...invoice, id: "conflict", placeOfSupply: "27 Karnataka" },
    { ...invoice, id: "unknown", placeOfSupply: "00" },
    { ...invoice, id: "mode", placeOfSupply: "Karnataka" },
  ];
  const report = gstReport(
    { invoices, notes: [], postings: invoices.flatMap((i) => post(i)) },
    "2026-03",
  );
  expect(filterGst(report.rows, "", "GSTIN", "")).toHaveLength(3);
  expect(filterGst(report.rows, "", "Place of supply", "")).toHaveLength(3);
  expect(report.sale).toMatchObject({ cgst: 6n, sgst: 6n, igst: 0n, ledgerTax: 12n });
  const papers = gstWorkpapers(report, invoice.company.taxId);
  expect(papers.gstr1[2]).toMatchObject({ count: 6, tax: 12n });
  expect(papers.breakdown).toEqual([]);
  const csv = gstr1Csv(papers);
  expect(csv).toContain("27ABCCE1234F1Z3");
  expect(csv).toMatch(/Customer GSTIN.*historical state code/i);
  expect(csv).toMatch(/Customer GSTIN.*check(sum| digit)/i);
  expect(csv).toMatch(/Company GSTIN.*check(sum| digit)/i);
  expect(csv).toContain("tax mode");
});

it("checks supplier state against coded place and reviews only lines in the note", () => {
  const extra = { ...invoice.items[0]!, hsn: "", rate: 0 };
  const doc = { ...invoice, items: [...invoice.items, extra], placeOfSupply: "29" };
  const { rows } = gstReport({
    invoices: [doc],
    notes: [note],
    postings: [...post(doc), ...post(doc, note)],
  });
  expect(filterGst(rows, "", "HSN / SAC", "").map((r) => r.type)).toEqual(["Invoice"]);
  expect(filterGst(rows, "", "Place of supply", "8708")).toHaveLength(2);
});

it("quotes spreadsheet formulas and embedded delimiters without turning signed amounts into text", () => {
  const doc = {
    ...invoice,
    reference: "\t+X",
    party: { ...invoice.party, name: ' \u200b＝1,"Shop"\nSouth' },
    placeOfSupply: "@test",
  };
  const { rows } = gstReport({
    invoices: [doc],
    notes: [note],
    postings: [...post(doc), ...post(doc, note)],
  });
  const csv = gstCsv(filterGst(rows, "sale", "", "cn1"));
  expect(csv.startsWith("\ufeff")).toBe(true);
  expect(csv).toContain('"\' \u200b＝1,""Shop""\nSouth"');
  expect(csv).toContain('"\'\t+X"');
  expect(csv).toContain('"\'@test"');
  expect(csv).toContain('"-0.01","-0.14"');
  expect(csv).not.toContain('"Invoice"');
});

it("keeps HSN rates distinct, totals each sale once in CSV and excludes purchase returns from outward figures", () => {
  const extra = { ...invoice.items[0]!, rate: 100, quantity: 1, taxBps: 1800 };
  const sale = {
    ...invoice,
    items: [...invoice.items, extra],
    subtotal: 139,
    tax: 20,
    total: 159,
    party: { ...invoice.party, name: "=Shop" },
  };
  const bill: Invoice = {
    ...invoice,
    id: "bill",
    number: "B-100",
    kind: "purchase",
    taxMode: "interstate",
    placeOfSupply: "29",
  };
  const debit: Note = {
    ...note,
    id: "dn",
    number: "DN-1",
    invoiceId: bill.id,
    kind: "debit",
    date: bill.date,
  };
  const report = gstReport(
    {
      invoices: [sale, bill],
      notes: [debit],
      postings: [...post(sale), ...post(bill), ...post(bill, debit)],
    },
    "2026-03",
  );
  const papers = gstWorkpapers(report, invoice.company.taxId.toLowerCase());
  expect(papers.held).toEqual([]);
  expect(papers.breakdown).toEqual([
    { hsn: "8708", rate: 500, subtotal: 39n, tax: 2n },
    { hsn: "8708", rate: 1800, subtotal: 100n, tax: 18n },
  ]);
  expect(papers.gstr3b[0]).toMatchObject({ count: 1, subtotal: 139n, tax: 20n });
  expect(papers.gstr3b[1]).toMatchObject({ count: 2, subtotal: 26n, igst: 1n });
  expect(codeSources(papers, papers.breakdown[1]!)).toMatchObject([
    { count: 1, subtotal: 100n, tax: 18n },
  ]);
  expect(
    sectionEntries(papers, papers.gstr3b[1]!)
      .map((e) => e.row.type)
      .sort(),
  ).toEqual(["Bill", "Debit note"]);
  expect(hsnCsv(papers, papers.breakdown.slice(1))).not.toContain('"8708","5",');
  const csv = gstr1Csv(papers);
  expect(csv.split("\r\n")).toHaveLength(3);
  expect(csv.match(/"1\.59"/g)).toHaveLength(1);
  expect(csv).toContain('"\'=Shop"');
  expect(csv).not.toContain("B-100");
  expect(csv).not.toContain("DN-1");
});

it("holds mixed-rate, unregistered and other-registration documents without dropping their book values", () => {
  const mixed = {
    ...invoice,
    items: [...invoice.items, { ...invoice.items[0]!, taxBps: 0 }],
    subtotal: 78,
    total: 80,
  };
  const other = {
    ...invoice,
    id: "other",
    company: { ...invoice.company, taxId: "27ABCCE1234F2Z1" },
  };
  const missing = { ...invoice, id: "blank", party: { ...invoice.party, taxId: "" } };
  const same = {
    ...invoice,
    id: "same",
    party: { ...invoice.party, taxId: invoice.company.taxId.toLowerCase() },
  };
  const noStateCode = { ...invoice, id: "no-code", placeOfSupply: "Maharashtra" };
  const invoices = [mixed, other, missing, same, noStateCode];
  const report = gstReport(
    { invoices, notes: [], postings: invoices.flatMap((i) => post(i)) },
    "2026-03",
  );
  const papers = gstWorkpapers(report, invoice.company.taxId);
  expect(papers.gstr1[0]).toMatchObject({ count: 0, tax: 0n });
  expect(papers.gstr3b[0]).toMatchObject({ count: 0, tax: 0n });
  expect(papers.gstr1[2]).toMatchObject({
    count: 5,
    subtotal: report.sale.subtotal,
    tax: report.sale.tax,
  });
  expect(papers.breakdown).toEqual([]);
  const csv = gstr1Csv(papers);
  expect(csv.split("\r\n")).toHaveLength(6);
  expect(csv).toContain("same GSTIN");
  expect(csv).toContain("zero-rate");
  expect(csv).toContain("current registration");
  expect(csv).toContain("Customer GSTIN missing");
  expect(csv).toContain("Confirm the state code in the saved place of supply");
});
