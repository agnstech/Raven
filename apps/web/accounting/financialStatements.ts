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
export function trialBalance(lines: Posting[], { from, to }: Period) {
  const balances = new Map<Account, Balance>();
  for (const line of lines) {
    if (to && line.date > to) continue;
    const balance = balances.get(line.account) ?? {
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
    balances.set(line.account, balance);
  }
  return balances;
}

export function ledgerEntries(lines: Posting[], { from, to }: Period) {
  const opening = lines.reduce(
    (sum, line) => (line.date < from ? sum + (BigInt(line.debit) - BigInt(line.credit)) : sum),
    0n,
  );
  let closing = opening;
  let debit = 0n;
  let credit = 0n;
  const rows = lines
    .filter((line) => line.date >= from && (!to || line.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((line) => {
      const dr = BigInt(line.debit);
      const cr = BigInt(line.credit);
      debit += dr;
      credit += cr;
      closing += dr - cr;
      return { ...line, balance: closing };
    });
  return { opening, debit, credit, closing, rows };
}

type StatementRow = [label: string, value: bigint, total?: boolean];
export type Report = "Profit & loss" | "Balance sheet" | "GST summary";

export function statementRows(lines: Posting[], period: Period, report: Report): StatementRow[] {
  const balanceSheet = report === "Balance sheet";
  // Ignore the hidden start date when switching from a period report to the balance sheet.
  const balances = trialBalance(
    balanceSheet || !period.from ? lines : lines.filter((line) => line.date >= period.from),
    period,
  );
  if (!balances.size) return [];
  const amount = (account: Account) => balances.get(account)?.closing ?? 0n;
  const input = amount("Input tax");
  const output = -amount("Output tax");
  if (report === "GST summary") {
    return [
      ["Output tax on sales", output],
      ["Input tax on purchases", input],
      ["Difference", output - input, true],
    ];
  }

  const sales = -amount("Sales");
  const otherIncome = -amount("Other income");
  const purchases = amount("Purchases");
  const expenses = amount("Expenses");
  const income = sales + otherIncome;
  const costs = purchases + expenses;
  const result = income - costs;
  if (!balanceSheet) {
    return [
      ["Sales excluding tax", sales],
      ["Other income", otherIncome],
      ["Total income", income, true],
      ["Purchases excluding tax", purchases],
      ["Expenses", expenses],
      ["Total costs", costs, true],
      ["Net profit / loss", result, true],
    ];
  }

  const assets =
    amount("Cash") + amount("Bank") + amount("Receivables") + input + amount("Other assets");
  const liabilities = -amount("Payables") + output - amount("Other liabilities");
  const equity = -amount("Capital") - amount("Opening equity") + result;
  return [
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
  ];
}
