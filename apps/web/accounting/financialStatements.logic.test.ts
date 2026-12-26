import { expect, it } from "vite-plus/test";
import type { Posting } from "./books";
import { formatPaise, ledgerEntries, statementRows, trialBalance } from "./financialStatements";

const period = { from: "2026-02-01", to: "2026-02-28" };

function entry(date: string, amounts: Partial<Record<Posting["account"], number>>): Posting[] {
  return Object.entries(amounts).map(([account, value]) => ({
    id: date + account,
    groupId: date,
    invoiceId: "",
    partyId: "",
    date,
    memo: "",
    account: account as Posting["account"],
    debit: Math.max(value, 0),
    credit: Math.max(-value, 0),
  }));
}

it("expenses purchases, separates tax and carries prior earnings only into the balance sheet", () => {
  const lines = [
    ...entry("2026-01-01", {
      Bank: 10000,
      "Other assets": 3000,
      "Other liabilities": -1200,
      "Opening equity": -11800,
    }),
    ...entry("2026-01-15", { Receivables: 2000, Sales: -2000 }),
    ...entry(period.from, { Receivables: 5900, Sales: -5000, "Output tax": -900 }),
    ...entry("2026-02-03", { Purchases: 2000, "Input tax": 360, Payables: -2360 }),
    ...entry("2026-02-04", { Bank: 5000, Capital: -5000 }),
    ...entry("2026-02-06", { Bank: -1000, Cash: 1000 }),
    ...entry("2026-02-21", { Bank: -400, Expenses: 400 }),
    ...entry(period.to, { Bank: 250, "Other income": -250 }),
    ...entry("2026-03-01", { Bank: -700, Expenses: 700 }),
  ];
  expect(Object.fromEntries(statementRows(lines, period, "Profit & loss"))).toMatchObject({
    "Total income": 5250n,
    "Total costs": 2400n,
    "Net profit / loss": 2850n,
  });
  expect(Object.fromEntries(statementRows(lines, period, "Balance sheet"))).toMatchObject({
    Bank: 13850n,
    Cash: 1000n,
    "Opening equity": 11800n,
    Capital: 5000n,
    "Cumulative profit / loss": 4850n,
    "Total liabilities": 4460n,
    "Total equity": 21650n,
    "Total assets": 26110n,
    "Total liabilities and equity": 26110n,
  });
  expect(Object.fromEntries(statementRows(lines, period, "GST summary")).Difference).toBe(540n);
});

it("keeps same-day reversals in turnover and the running ledger without overstating costs", () => {
  const lines = [
    ...entry(period.to, { Expenses: 125, Cash: -125 }),
    ...entry("2026-01-01", { Cash: 500, "Opening equity": -500 }),
    ...entry(period.from, { Expenses: 80, Cash: -80 }),
    ...entry(period.from, { Expenses: -80, Cash: 80 }),
    ...entry("2026-03-01", { Expenses: 30, Cash: -30 }),
  ];
  const balances = trialBalance(lines, period);
  expect(balances.get("Cash")).toEqual({ opening: 500n, debit: 80n, credit: 205n, closing: 375n });
  expect(balances.get("Opening equity")).toEqual({
    opening: -500n,
    debit: 0n,
    credit: 0n,
    closing: -500n,
  });
  const cash = ledgerEntries(
    lines.filter((line) => line.account === "Cash"),
    period,
  );
  expect(cash.rows.map((line) => line.balance)).toEqual([420n, 500n, 375n]);
  expect(cash.closing).toBe(balances.get("Cash")?.closing);
  expect(
    Object.fromEntries(statementRows(lines, period, "Profit & loss"))["Net profit / loss"],
  ).toBe(-125n);
});

it("uses note posting dates for GST, profit and party balances, including same-day reversals", () => {
  const lines = [
    ...entry("2026-01-01", { Receivables: 11800, Sales: -10000, "Output tax": -1800 }),
    ...entry("2026-01-03", { Payables: -5900, Purchases: 5000, "Input tax": 900 }),
    ...entry(period.from, { Receivables: -3540, Sales: 3000, "Output tax": 540 }),
    ...entry(period.from, { Payables: 1180, Purchases: -1000, "Input tax": -180 }),
    ...entry(period.to, { Receivables: -590, Sales: 500, "Output tax": 90 }),
    ...entry(period.to, { Receivables: 590, Sales: -500, "Output tax": -90 }),
    ...entry("2026-03-01", { Bank: 8260, Receivables: -8260 }),
  ];
  const party = ledgerEntries(
    lines.filter((line) => line.account === "Receivables" || line.account === "Payables"),
    period,
  );
  expect(party.opening).toBe(5900n);
  expect(party.rows.map((line) => line.balance)).toEqual([2360n, 3540n, 2950n, 3540n]);
  expect(Object.fromEntries(statementRows(lines, period, "GST summary"))).toEqual({
    "Output tax on sales": -540n,
    "Input tax on purchases": -180n,
    Difference: -360n,
  });
  expect(Object.fromEntries(statementRows(lines, period, "Profit & loss"))).toMatchObject({
    "Net profit / loss": -2000n,
  });
  expect(Object.fromEntries(statementRows(lines, period, "Balance sheet"))).toMatchObject({
    Receivables: 8260n,
    Payables: 4720n,
    "Total assets": 8980n,
    "Total liabilities and equity": 8980n,
  });
});

it("preserves exact paise across large turnover, reversals and signed exports", () => {
  const large = Number.MAX_SAFE_INTEGER;
  const lines = [
    ...entry(period.from, { Expenses: large, Bank: -large }),
    ...entry(period.from, { Expenses: 2, Bank: -2 }),
    ...entry(period.from, { Expenses: -large, Bank: large }),
  ];
  const bank = ledgerEntries(
    lines.filter((line) => line.account === "Bank"),
    period,
  );
  expect(bank.closing).toBe(-2n);
  expect(trialBalance(lines, period).get("Bank")?.credit).toBe(9007199254740993n);
  expect(formatPaise(bank.credit, "csv")).toBe("90071992547409.93");
  expect(formatPaise(bank.closing, "csv")).toBe("-0.02");
  expect(formatPaise(large - 1, "csv")).toBe("90071992547409.90");
  expect(Object.fromEntries(statementRows(lines, period, "Balance sheet"))).toMatchObject({
    "Total assets": -2n,
    "Total liabilities and equity": -2n,
  });
});
