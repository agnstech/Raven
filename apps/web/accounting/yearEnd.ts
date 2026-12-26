import type { Posting } from "./books.ts";
import { trialBalance, trialTotals } from "./financialStatements.ts";

const flow = new Set(["Sales", "Purchases", "Other income", "Expenses"]);

// Raven keeps one continuous journal. Only the opening worksheet rolls historical
// income and expenses into equity. Posting another voucher would double-count them.
export function yearEnd(lines: Posting[], through: string) {
  const from = String(Number(through.slice(0, 4)) - 1).padStart(4, "0") + "-04-01";
  const balances = trialBalance(lines, { from, to: through });
  const totals = trialTotals(balances);
  const groups = new Map<string, string>();
  for (const line of lines) {
    if (line.date <= through && line.accountGroup) groups.set(line.account, line.accountGroup);
  }
  let result = 0n;
  let cumulative = 0n;
  const rows: { account: string; amount: bigint; derived: boolean }[] = [];
  for (const [account, balance] of balances) {
    if (flow.has(groups.get(account) ?? account)) {
      result += balance.credit - balance.debit;
      cumulative += balance.closing;
    } else if (balance.closing) rows.push({ account, amount: balance.closing, derived: false });
  }
  rows.sort((a, b) => a.account.localeCompare(b.account, "en-IN"));
  if (cumulative)
    rows.push({ account: "Accumulated profit / loss", amount: cumulative, derived: true });
  let debit = 0n;
  let credit = 0n;
  for (const { amount } of rows) {
    if (amount > 0n) debit += amount;
    else credit -= amount;
  }
  const balanced = debit === credit && Object.values(totals).every((t) => t.debit === t.credit);
  return {
    from,
    through,
    next: through.slice(0, 4) + "-04-01",
    totals,
    result,
    rows,
    debit,
    credit,
    balanced,
  };
}
