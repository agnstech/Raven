import type { Invoice, Posting } from "./books.ts";

// Paid and credited already exclude reversals. Statements use postings independently.
export function netTotal(invoice: Invoice) {
  return invoice.status === "issued" ? invoice.total - (invoice.credited ?? 0) : 0;
}

export function outstanding(invoice: Invoice) {
  return Math.max(0, netTotal(invoice) - invoice.paid);
}

export const sumOpen = (rows: Invoice[]) => rows.reduce((s, d) => s + outstanding(d), 0);

export function invoiceSummary(rows: Invoice[], asOf: string) {
  const result = { net: 0, paid: 0, credited: 0, open: 0, overdue: 0 };
  for (const row of rows) {
    if (row.status !== "issued") continue;
    const balance = outstanding(row);
    result.net += netTotal(row);
    result.paid += row.paid;
    result.credited += row.credited ?? 0;
    result.open += balance;
    if (row.dueDate < asOf) result.overdue += balance;
  }
  return result;
}

type Period = { from: string; to: string };
type Account = Posting["account"];

export function financialYears(lines: Posting[], today: string) {
  const startYear = (date: string) => Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);
  const current = startYear(today);
  const years = new Set([current, current - 1, current - 2]);
  for (const line of lines) years.add(startYear(line.date));
  return [...years]
    .sort((a, b) => b - a)
    .map((year) => ({
      label:
        `FY ${year}–${String(year + 1).slice(-2)}` +
        (year === current ? " · Current" : year === current - 1 ? " · Previous" : ""),
      from: year + "-04-01",
      to: year + 1 + "-03-31",
    }));
}

// Individually safe postings can exceed the safe integer range when added together.
type Balance = { opening: bigint; debit: bigint; credit: bigint; closing: bigint };

const rupees = new Intl.NumberFormat("en-IN");
export function formatPaise(value: number | bigint, mode: "display" | "csv" = "display") {
  const amount = BigInt(value);
  const absolute = amount < 0n ? -amount : amount;
  const whole = absolute / 100n;
  const fraction = absolute % 100n;
  const decimals = "." + String(fraction).padStart(2, "0");
  if (mode === "csv") return (amount < 0n ? "-" : "") + whole + decimals;
  return (amount < 0n ? "−₹" : "₹") + rupees.format(whole) + (fraction ? decimals : "");
}

// Reversals are separate postings. Keep both sides in turnover and let them cancel in balances.
export function trialBalance(lines: Posting[], { from, to }: Period, groupAccounts = false) {
  const balances = new Map<Account, Balance>();
  for (const line of lines) {
    if (to && line.date > to) continue;
    const key = groupAccounts ? (line.accountGroup ?? line.account) : line.account;
    const balance = balances.get(key) ?? {
      opening: 0n,
      debit: 0n,
      credit: 0n,
      closing: 0n,
    };
    const debit = BigInt(line.debit);
    const credit = BigInt(line.credit);
    const net = debit - credit;
    if (line.date < from) balance.opening += net;
    else {
      balance.debit += debit;
      balance.credit += credit;
    }
    balance.closing += net;
    balances.set(key, balance);
  }
  return balances;
}

export function trialTotals(balances: Map<Account, Balance>) {
  const opening = { debit: 0n, credit: 0n };
  const movement = { debit: 0n, credit: 0n };
  const closing = { debit: 0n, credit: 0n };
  for (const balance of balances.values()) {
    if (balance.opening > 0n) opening.debit += balance.opening;
    else opening.credit -= balance.opening;
    movement.debit += balance.debit;
    movement.credit += balance.credit;
    if (balance.closing > 0n) closing.debit += balance.closing;
    else closing.credit -= balance.closing;
  }
  return { opening, movement, closing };
}

type LedgerEntry = Posting & { balance?: bigint };
type LedgerEntries<Row extends LedgerEntry> = {
  opening: bigint;
  debit: bigint;
  credit: bigint;
  closing: bigint;
  rows: Row[];
};

export function ledgerEntries(
  lines: Posting[],
  period: Period,
): LedgerEntries<Posting & { balance: bigint }>;
export function ledgerEntries(
  lines: Posting[],
  period: Period,
  includeRunningBalance: boolean,
): LedgerEntries<LedgerEntry>;
export function ledgerEntries(
  lines: Posting[],
  { from, to }: Period,
  includeRunningBalance = true,
) {
  let opening = 0n;
  const rows: LedgerEntry[] = [];
  for (const line of lines) {
    if (line.date < from) opening += BigInt(line.debit) - BigInt(line.credit);
    else if (!to || line.date <= to) rows.push(line);
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let closing = opening;
  let debit = 0n;
  let credit = 0n;
  rows.forEach((line, index) => {
    const dr = BigInt(line.debit);
    const cr = BigInt(line.credit);
    debit += dr;
    credit += cr;
    if (includeRunningBalance) {
      closing += dr - cr;
      rows[index] = { ...line, balance: closing };
    }
  });
  if (!includeRunningBalance) closing = opening + debit - credit;
  return { opening, debit, credit, closing, rows };
}

type StatementRow = [label: string, value: bigint, total?: boolean];
export type Report = "Profit & loss" | "Balance sheet" | "GST summary";

export function statementRows(lines: Posting[], period: Period, report: Report): StatementRow[] {
  return financialStatement(lines, period, report).rows;
}

export function statementPostings(
  lines: Posting[],
  { from, to }: Period,
  report: Report,
  label: string,
) {
  const groups: Record<string, string> = {
    "Sales excluding tax": "Sales",
    "Purchases excluding tax": "Purchases",
    "Output tax on sales": "Output tax",
    "Input tax on purchases": "Input tax",
  };
  const group = groups[label] ?? label;
  return lines
    .filter(
      (line) =>
        (line.accountGroup ?? line.account) === group &&
        (report === "Balance sheet" || line.date >= from) &&
        (!to || line.date <= to),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function financialStatement(lines: Posting[], period: Period, report: Report) {
  const balances = trialBalance(lines, period, true);
  const opening = (account: Account) => balances.get(account)?.opening ?? 0n;
  const closing = (account: Account) => balances.get(account)?.closing ?? 0n;
  const movement = (account: Account) => closing(account) - opening(account);
  const before = statement(opening, report);
  const after = statement(closing, report);
  const hasActivity = Array.from(balances.values()).some((b) => b.debit || b.credit);
  const rows =
    report === "Balance sheet"
      ? balances.size
        ? after.rows
        : []
      : hasActivity
        ? statement(movement, report).rows
        : [];
  const summary = balances.size
    ? {
        label: after.label,
        opening: before.total,
        movement: after.total - before.total,
        closing: after.total,
      }
    : null;
  return { rows, summary };
}

function statement(
  amount: (account: Account) => bigint,
  report: Report,
): {
  label: string;
  total: bigint;
  rows: StatementRow[];
} {
  const input = amount("Input tax");
  const output = -amount("Output tax");
  if (report === "GST summary") {
    return {
      label: "Cumulative GST difference",
      total: output - input,
      rows: [
        ["Output tax on sales", output],
        ["Input tax on purchases", input],
        ["Difference", output - input, true],
      ],
    };
  }

  const sales = -amount("Sales");
  const otherIncome = -amount("Other income");
  const purchases = amount("Purchases");
  const expenses = amount("Expenses");
  const income = sales + otherIncome;
  const costs = purchases + expenses;
  const result = income - costs;
  if (report === "Profit & loss") {
    return {
      label: "Cumulative profit / loss",
      total: result,
      rows: [
        ["Sales excluding tax", sales],
        ["Other income", otherIncome],
        ["Total income", income, true],
        ["Purchases excluding tax", purchases],
        ["Expenses", expenses],
        ["Total costs", costs, true],
        ["Net profit / loss", result, true],
      ],
    };
  }

  const assets =
    amount("Cash") + amount("Bank") + amount("Receivables") + input + amount("Other assets");
  const liabilities = -amount("Payables") + output - amount("Other liabilities");
  const equity = -amount("Capital") - amount("Opening equity") + result;
  return {
    label: "Total assets",
    total: assets,
    rows: [
      ["Cash", amount("Cash")],
      ["Bank", amount("Bank")],
      ["Receivables", amount("Receivables")],
      ["Input tax", input],
      ["Other assets", amount("Other assets")],
      ["Total assets", assets, true],
      ["Payables", -amount("Payables")],
      ["Output tax", output],
      ["Other liabilities", -amount("Other liabilities")],
      ["Total liabilities", liabilities, true],
      ["Capital", -amount("Capital")],
      ["Opening equity", -amount("Opening equity")],
      ["Cumulative profit / loss", result],
      ["Total equity", equity, true],
      ["Total liabilities and equity", liabilities + equity, true],
    ],
  };
}
