import type { Voucher } from "./vouchers";

export interface ExpenseFinding {
  vouchers: Voucher[];
  account: string;
  paidFrom: string;
  amount: number;
  highAgainstMedian?: number;
}

function normalized(text: string) {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

export function reviewExpenses(vouchers: readonly Voucher[]) {
  // Stable sort preserves posting order within a day, including backdated entries.
  const active = vouchers
    .filter((v) => v.kind === "expense" && !v.reversed)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const findings: ExpenseFinding[] = [];
  const histories = new Map<string, { amounts: number[]; date: string; median?: number }>();
  const groups = new Map<string, ExpenseFinding>();
  let checked = 0;
  let day = "";
  for (const voucher of active) {
    // Only use complete expense and payment lines, including in restored books.
    const debit = voucher.lines.find((line) => line.debit > 0 && line.credit === 0);
    const credit = voucher.lines.find((line) => line.credit > 0 && line.debit === 0);
    if (
      voucher.lines.length !== 2 ||
      !debit ||
      !credit ||
      (credit.account !== "Cash" && credit.account !== "Bank") ||
      debit.debit !== credit.credit ||
      !Number.isSafeInteger(debit.debit)
    )
      continue;
    checked++;
    if (day !== voucher.date) {
      groups.clear();
      day = voucher.date;
    }
    const paidFrom = credit.account;
    const { account, debit: amount } = debit;
    let history = histories.get(account);
    if (!history) {
      history = { amounts: [], date: day };
      histories.set(account, history);
    }
    // Freeze the comparison for the whole day so peers cannot raise their own threshold.
    if (history.date !== day) {
      history.date = day;
      if (history.amounts.length === 5) {
        history.median = history.amounts.toSorted((a, b) => a - b)[2]!;
      }
    }
    history.amounts.push(amount);
    if (history.amounts.length > 5) history.amounts.shift();

    const reference = normalized(voucher.reference);
    const key = JSON.stringify([
      account,
      paidFrom,
      amount,
      reference,
      reference ? "" : normalized(voucher.memo),
    ]);
    const match = groups.get(key);
    if (match) {
      match.vouchers.push(voucher);
      // Emit a group once, even when thousands match or both rules apply.
      if (match.vouchers.length === 2 && !match.highAgainstMedian) findings.push(match);
      continue;
    }
    const group: ExpenseFinding = { account, paidFrom, amount, vouchers: [voucher] };
    groups.set(key, group);
    if (history.median && amount >= 3 * history.median) {
      group.highAgainstMedian = history.median;
      findings.push(group);
    }
  }
  return { checked, findings: findings.reverse() };
}
