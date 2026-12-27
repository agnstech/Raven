import { expect, it } from "vite-plus/test";
import { defaultTemplate, emptyDetails, type Invoice, type Posting } from "./books.ts";
import type { Note } from "./notes.ts";
import { gstReport } from "./gst.ts";
import { gstWorkpapers } from "./gstWorkpapers.ts";
import { gstr1Preparation } from "./gstr1Preparation.ts";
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
function prepare(doc = invoice, credit?: Note) {
  const report = gstReport(
    {
      invoices: [doc],
      notes: credit ? [credit] : [],
      advances: [],
      postings: [...post(doc), ...(credit ? post(doc, credit) : [])],
    },
    (credit ?? doc).date.slice(0, 7),
  );
  return gstr1Preparation(gstWorkpapers(report, invoice.company.taxId), report.advances);
}
it("exports rupee amounts, recipient, period and explicit draft status", () => {
  expect(prepare().draft).toMatchObject({
    fp: "032026",
    schemaVerified: false,
    preparationOnly: true,
    b2b: [
      {
        ctin: invoice.party.taxId,
        inv: [
          {
            inum: "INV-1",
            idt: "31-03-2026",
            pos: "27",
            val: 0.41,
            itms: [{ itm_det: { txval: 0.39, rt: 5, camt: 0.01, samt: 0.01, iamt: 0 } }],
          },
        ],
      },
    ],
  });
});
it("keeps registered credits positive in their posting period", () => {
  expect(prepare(invoice, note).draft).toMatchObject({
    fp: "042026",
    b2b: [],
    cdnr: [{ nt: [{ ntty: "C", nt_num: "CN1", val: 0.14 }] }],
  });
});
it("blocks missing registrations and inconsistent rates", () => {
  expect(prepare({ ...invoice, party: { ...invoice.party, taxId: "" } }).draft).toBeNull();
  expect(
    prepare({ ...invoice, items: [{ ...invoice.items[0]!, taxBps: 1800 }] }).held,
  ).toHaveLength(1);
});
it("blocks a whole period for customer advances or ledger gaps", () => {
  const report = gstReport(
    {
      invoices: [invoice],
      notes: [],
      postings: post(invoice),
      advances: [
        {
          id: "a",
          partyId: "p",
          kind: "sale",
          events: [],
          amount: 100,
          date: invoice.date,
          method: "cash",
          reference: "",
        },
      ],
    },
    "2026-03",
  );
  const papers = gstWorkpapers(report, invoice.company.taxId);
  expect(gstr1Preparation(papers, report.advances).draft).toBeNull();
  expect(gstr1Preparation({ ...papers, salesGap: true }, []).draft).toBeNull();
});
it("groups exact mixed rates and holds ambiguous odd paise splits", () => {
  const mixed = {
    ...invoice,
    items: [
      ...invoice.items,
      { description: "Parts", hsn: "8708", rate: 100, quantity: 1, taxBps: 1800 },
    ],
    subtotal: 139,
    tax: 20,
    total: 159,
  };
  expect(prepare(mixed).draft?.b2b[0]?.inv[0]?.itms.map((item) => item.itm_det.camt)).toEqual([
    0.01, 0.09,
  ]);
  const odd = {
    ...mixed,
    items: [{ ...mixed.items[0]!, quantity: 1 }, mixed.items[1]!],
    subtotal: 113,
    tax: 19,
    total: 132,
  };
  expect(prepare(odd).held[0]?.reasons).toContain(
    "Multiple rates need a verified component split by rate.",
  );
});
import { categories, categoryCsv } from "./gstDashboard.ts";
it("separates possible B2C without promoting missing IDs to confirmed supply", () => {
  const doc = { ...invoice, party: { ...invoice.party, taxId: "" } };
  const report = gstReport(
    { invoices: [doc], notes: [], advances: [], postings: post(doc) },
    "2026-03",
  );
  const groups = categories(gstWorkpapers(report, invoice.company.taxId));
  expect(groups.find((g) => g.label === "Possible B2C")?.tax).toBe(2n);
  expect(groups.flatMap((g) => g.entries)).toHaveLength(1);
  expect(categoryCsv(groups, report.month)).toContain("cannot establish B2C");
});
