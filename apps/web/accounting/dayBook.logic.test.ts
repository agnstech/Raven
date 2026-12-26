import { expect, it } from "vite-plus/test";
import { defaultTemplate, emptyDetails, type Invoice, type Posting } from "./books";
import {
  dayBookCsv,
  dayBookPeriods,
  dayBookReport,
  entryTotals,
  filterDayBook,
  type DayBookEntry,
} from "./dayBook.ts";
import { trialBalance } from "./financialStatements";
import { reviewStatement } from "./reconciliation";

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
  amounts: Record<Posting["account"], number>,
  fields: Partial<Posting> = {},
): Posting[] {
  return Object.entries(amounts).map(([account, value]) => ({
    id: groupId + account,
    groupId,
    date,
    memo,
    account,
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
  const searchTextCache = new WeakMap<DayBookEntry, string>();
  expect(filterDayBook(rows, " ", "Reversals", "Sales", searchTextCache)).toEqual([
    rows[4],
    rows[5],
  ]);
  expect(searchTextCache.has(rows[4]!)).toBe(false);
  expect(filterDayBook(rows, "  RETURN  ", "Reversals", "Sales", searchTextCache)).toEqual([
    rows[4],
  ]);
  expect(searchTextCache.has(rows[4]!)).toBe(true);
  expect(searchTextCache.has(rows[2]!)).toBe(false);
  expect(searchTextCache.has(rows[3]!)).toBe(false);
  expect(
    filterDayBook(rows, "11.80 SALES OUTPUT TAX", "Reversals", "Sales", searchTextCache),
  ).toEqual([rows[4]]);
  expect(balances.Cash).toMatchObject({ inflow: 3000n, outflow: 3000n, closing: 0n });
  expect(balances.Bank).toMatchObject({ inflow: 450n, outflow: 450n, closing: 0n });
});

it("links advance applications and corrections to the advance and matches each real bank movement once", () => {
  const funding = { advanceId: "a", invoiceId: "" };
  const applied = { advanceId: "a", advanceEventId: "use", invoiceId: invoice.id };
  const refund = { ...funding, advanceEventId: "mistake" };
  const postings = [
    ...event("a", "Customer advance", { Bank: 5000, "Other liabilities": -5000 }, funding),
    ...event("use", "Applied", { Receivables: -1000, "Other liabilities": 1000 }, applied),
    ...event(
      "undo-use",
      "Correction",
      { Receivables: 1000, "Other liabilities": -1000 },
      {
        ...applied,
        reversesAdvanceId: "use",
      },
    ),
    ...event("mistake", "Refund", { Bank: -2000, "Other liabilities": 2000 }, refund),
    ...event(
      "undo-refund",
      "Correction",
      { Bank: 2000, "Other liabilities": -2000 },
      {
        ...refund,
        reversesAdvanceId: "mistake",
      },
    ),
    ...event(
      "real",
      "Refund",
      { Bank: -2000, "Other liabilities": 2000 },
      {
        ...funding,
        advanceEventId: "real",
      },
    ),
  ];
  const bank = { date, method: "bank" } as const;
  const { rows, balances } = dayBookReport(
    {
      ...books,
      postings,
      advances: [
        {
          ...bank,
          id: "a",
          partyId: invoice.partyId,
          kind: "sale",
          amount: 5000,
          reference: "A1",
          events: [
            {
              id: "use",
              type: "apply",
              date,
              amount: 1000,
              invoiceId: invoice.id,
              reference: "U1",
              reversed: true,
            },
            {
              ...bank,
              id: "mistake",
              type: "refund",
              amount: 2000,
              reference: "R1",
              reversed: true,
            },
            { ...bank, id: "real", type: "refund", amount: 2000, reference: "R2" },
          ],
        },
      ],
    },
    period,
  );
  expect(rows.map((r) => [r.type, r.status, r.reference, r.bank])).toEqual([
    ["Customer advance", "Posted", "A1", 5000n],
    ["Advance applied", "Reversed", "U1", 5000n],
    ["Advance applied", "Reversal", "U1", 5000n],
    ["Advance refund", "Reversed", "R1", 3000n],
    ["Advance refund", "Reversal", "R1", 5000n],
    ["Advance refund", "Posted", "R2", 3000n],
  ]);
  for (const row of rows) expect(row.source).toEqual({ page: "advances", id: "a" });
  expect(filterDayBook(rows, "U1", "Reversals", "Receivables")).toEqual([rows[2]]);
  const limited = dayBookReport({ ...books, postings, invoices: [], parties: [] }, period);
  expect(limited.balances).toEqual(balances);
  expect(limited.rows.map((r) => r.status)).toEqual(rows.map((r) => r.status));
  const { open, preview } = reviewStatement(
    { postings, reconciliations: [] },
    [5000, -2000].map((amount) => ({ date, description: "Transfer", reference: "", amount })),
  );
  expect(open.map((p) => p.groupId)).toEqual(["a", "real"]);
  expect(preview.map((item) => item.suggestion?.groupId)).toEqual(["a", "real"]);
});

it("keeps a corrected supplier advance in the day book and excludes both bank lines from matching", () => {
  const fields = { advanceId: "s", invoiceId: "" };
  const postings = [
    ...event("s", "Supplier advance", { Bank: -2500, "Other assets": 2500 }, fields),
    ...event(
      "undo",
      "Correction",
      { Bank: 2500, "Other assets": -2500 },
      {
        ...fields,
        reversesAdvanceId: "s",
      },
    ),
  ];
  const { rows } = dayBookReport(
    {
      ...books,
      postings,
      advances: [
        {
          id: "s",
          partyId: invoice.partyId,
          kind: "purchase",
          date,
          amount: 2500,
          method: "bank",
          reference: "S1",
          reversed: true,
          events: [],
        },
      ],
    },
    period,
  );
  expect(rows.map((r) => [r.type, r.status, r.reference, r.bank])).toEqual([
    ["Supplier advance", "Reversed", "S1", -2500n],
    ["Supplier advance", "Reversal", "S1", 0n],
  ]);
  expect(reviewStatement({ postings, reconciliations: [] }, []).open).toEqual([]);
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
