import { expect, it } from "vite-plus/test";
import { defaultTemplate, emptyDetails, type Invoice, type Posting } from "./books";
import {
  dayBookCsv,
  dayBookPeriods,
  dayBookReport,
  entryTotals,
  filterDayBook,
} from "./dayBook.ts";
import { trialBalance } from "./financialStatements";

const date = "2026-04-01";
const period = { from: date, to: "2026-04-30" };
const invoice: Invoice = {
  id: "i",
  kind: "sale",
  date,
  dueDate: date,
  number: "INV-1",
  reference: "PO-1",
  notes: "",
  items: [],
  partyId: "p",
  party: { ...emptyDetails, name: "Mehta Textiles", id: "p", role: "customer" },
  company: { ...emptyDetails, id: "c", prefix: "INV", template: defaultTemplate },
  total: 11800,
  subtotal: 10000,
  tax: 1800,
  paid: 0,
  status: "issued",
};
const books = {
  invoices: [invoice],
  payments: [],
  vouchers: [],
  notes: [],
  parties: [invoice.party],
};

function event(
  groupId: string,
  memo: string,
  amounts: Partial<Record<Posting["account"], number>>,
  fields: Partial<Posting> = {},
): Posting[] {
  return Object.entries(amounts).map(([account, value]) => ({
    id: groupId + account,
    groupId,
    date,
    memo,
    account: account as Posting["account"],
    invoiceId: invoice.id,
    partyId: invoice.partyId,
    debit: Math.max(value, 0),
    credit: Math.max(-value, 0),
    ...fields,
  }));
}

it("uses inclusive calendar month and April–March financial years on both sides of the boundary", () => {
  expect(dayBookPeriods("2024-02-29").Month).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  expect(dayBookPeriods("2026-03-31")["FY 2025–26"]).toEqual({
    from: "2025-04-01",
    to: "2026-03-31",
  });
  expect(dayBookPeriods(date)["FY 2026–27"]).toEqual({ from: date, to: "2027-03-31" });
});

it("carries forward earlier postings, keeps original same-day order and preserves balances under filters", () => {
  const postings = [
    ...event("pay", "Receipt INV-1", { Bank: 11800, Receivables: -11800 }, { date: period.to }),
    ...event("sale", "INV-1", { Receivables: 11800, Sales: -10000, "Output tax": -1800 }),
    ...event(
      "start",
      "Opening",
      { Cash: 15000, "Opening equity": -15000 },
      { voucherId: "start", invoiceId: "", partyId: "" },
    ),
    ...event(
      "deposit",
      "Deposit",
      { Bank: 5000, Cash: -5000 },
      { voucherId: "deposit", invoiceId: "", partyId: "" },
    ),
    ...event("before", "Prior deposit", { Bank: 30000, Capital: -30000 }, { date: "2026-03-31" }),
    ...event("after", "Later", { Cash: 2000, Capital: -2000 }, { date: "2026-05-01" }),
  ];
  const { rows, balances } = dayBookReport(
    {
      ...books,
      postings,
      invoices: [invoice, { ...invoice, id: "draft", status: "draft" }],
      vouchers: [
        { id: "start", kind: "opening", date, lines: [], memo: "Opening", reference: "" },
        { id: "deposit", kind: "transfer", date, lines: [], memo: "Deposit", reference: "TX-22" },
      ],
    },
    period,
  );
  expect(rows.map((row) => [row.id, row.cash, row.bank])).toEqual([
    ["sale", 0n, 30000n],
    ["start", 15000n, 30000n],
    ["deposit", 10000n, 35000n],
    ["pay", 10000n, 46800n],
  ]);
  expect(entryTotals(rows)).toEqual({ debit: 43600n, credit: 43600n, imbalances: 0 });
  expect(balances.Cash).toEqual({
    opening: 0n,
    adjustments: 15000n,
    inflow: 0n,
    outflow: 5000n,
    closing: 10000n,
  });
  expect(balances.Bank).toEqual({
    opening: 30000n,
    adjustments: 0n,
    inflow: 16800n,
    outflow: 0n,
    closing: 46800n,
  });
  const trial = trialBalance(postings, period);
  expect(balances.Bank.closing).toBe(trial.get("Bank")?.closing);
  expect(balances.Cash.closing).toBe(trial.get("Cash")?.closing);
  expect(filterDayBook(rows, "mehta", "Receipt", "Bank")).toEqual([rows[3]]);
  expect(filterDayBook(rows, "TX-22", "", "Cash")[0]?.lines).toHaveLength(2);
  expect(filterDayBook(rows, "PO-1", "Sale", "Output tax")[0]?.lines).toHaveLength(3);
});

it("keeps voids, payment and return reversals distinct and routes reversal groups to their original sources", () => {
  const { rows, balances } = dayBookReport(
    {
      ...books,
      invoices: [{ ...invoice, status: "void" }],
      payments: [
        {
          id: "pay",
          invoiceId: "i",
          partyId: "p",
          date,
          amount: 3000,
          method: "cash",
          reference: "R1",
          reversed: true,
        },
      ],
      notes: [
        {
          id: "note",
          invoiceId: "i",
          kind: "credit",
          number: "CN00001",
          date,
          reversed: true,
          reason: "Return",
          lines: [],
          subtotal: 1000,
          tax: 180,
          total: 1180,
        },
      ],
      vouchers: [
        {
          id: "v",
          kind: "expense",
          date,
          lines: [],
          memo: "Reverse logistics",
          reference: "",
          reversed: true,
        },
      ],
      postings: [
        ...event("issue", "INV-1", { Receivables: 11800, Sales: -10000, "Output tax": -1800 }),
        ...event("pay", "Receipt INV-1", { Cash: 3000, Receivables: -3000 }),
        ...event("note", "Credit note CN00001 · INV-1", {
          Sales: 1000,
          "Output tax": 180,
          Receivables: -1180,
        }),
        ...event("unpay", "Reverse receipt INV-1", { Cash: -3000, Receivables: 3000 }),
        ...event("undo", "Reverse Credit note CN00001 · INV-1", {
          Sales: -1000,
          "Output tax": -180,
          Receivables: 1180,
        }),
        ...event("void", "Void INV-1", { Receivables: -11800, Sales: 10000, "Output tax": 1800 }),
        ...event(
          "v",
          "Reverse logistics",
          { Expenses: 450, Bank: -450 },
          { voucherId: "v", invoiceId: "", partyId: "" },
        ),
        ...event(
          "reverse",
          "Reverse Reverse logistics",
          { Expenses: -450, Bank: 450 },
          { voucherId: "v", invoiceId: "", partyId: "" },
        ),
      ],
    },
    period,
  );
  expect(rows.map((r) => r.status)).toEqual([
    "Voided",
    "Reversed",
    "Reversed",
    "Reversal",
    "Reversal",
    "Void",
    "Reversed",
    "Reversal",
  ]);
  expect(filterDayBook(rows, "", "Reversals", "").map((r) => r.source)).toEqual([
    { page: "invoice", id: "i" },
    { page: "notes", id: "note" },
    { page: "invoice", id: "i" },
    { page: "vouchers", id: "v" },
  ]);
  expect(balances.Cash).toMatchObject({ inflow: 3000n, outflow: 3000n, closing: 0n });
  expect(balances.Bank).toMatchObject({ inflow: 450n, outflow: 450n, closing: 0n });
});

it("distinguishes a purchase from its settlement and flags individually incomplete groups even if the register balances", () => {
  const postings = [
    ...event("bill", "PUR-1", { Purchases: 10000, "Input tax": 1800, Payables: -11800 }),
    ...event("paid", "Payment PUR-1", { Payables: 11800, Bank: -11800 }),
    ...event("orphan1", "Missing credit", { Expenses: 100 }, { invoiceId: "" }),
    ...event("orphan2", "Missing debit", { Capital: -100 }, { invoiceId: "" }),
  ];
  const { rows, balances } = dayBookReport(
    {
      ...books,
      postings,
      invoices: [{ ...invoice, kind: "purchase", number: "PUR-1" }],
    },
    period,
  );
  expect(rows[0]).toMatchObject({ type: "Purchase", bank: 0n });
  expect(rows[1]).toMatchObject({
    type: "Payment",
    bank: -11800n,
    source: { page: "invoice", id: "i" },
  });
  expect(balances.Bank.outflow).toBe(11800n);
  expect(entryTotals(rows)).toEqual({ debit: 23700n, credit: 23700n, imbalances: 2 });
});

it("exports full matched entries, guards formula cells and preserves signed paise beyond safe aggregate precision", () => {
  const large = Number.MAX_SAFE_INTEGER;
  const { rows } = dayBookReport(
    {
      ...books,
      postings: [
        ...event("a", "A", { Expenses: large, Bank: -large }, { invoiceId: "" }),
        ...event("b", ' =SUM(1,2) "bill"', { Expenses: 8, Bank: -8 }, { invoiceId: "" }),
      ],
    },
    period,
  );
  const csv = dayBookCsv(filterDayBook(rows, "bill", "", "Expenses"), "\u200b+cmd");
  expect(csv.startsWith("\ufeff")).toBe(true);
  expect(csv.split("\r\n")).toHaveLength(3);
  expect(csv).toContain(`"'\u200b+cmd"`);
  expect(csv).toContain(`"' =SUM(1,2) ""bill"""`);
  expect(csv).toContain('"Expenses",0.08,0.00');
  expect(csv).toContain('"Bank",0.00,0.08,0.00,-90071992547409.99');
});
