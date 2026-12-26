import type { Reply } from "./answers";
import { displayDate } from "./books";
import { formatPaise } from "./financialStatements";
import type { Voucher } from "./vouchers";

export const expenseExample = "₹1,250 for office supplies by UPI yesterday";
const command =
  /^(?:\/expense\b|(?:record|create|add|log|draft|book|prepare)\s+(?:an?\s+)?expense\b|(?:expense(?: voucher)?|(?:i )?(?:spent|paid))(?=\s+(?:of\s+)?(?:₹|inr|rs\.?|[+\d-])))/i;
export function isExpenseCommand(text: string) {
  return command.test(text.trimStart());
}

export function validExpenseDate(date: string, today: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !date.startsWith("0000") &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date &&
    date <= today
  );
}

export function expenseDate(value: string, today: string) {
  if (!value || value === "today") return today;
  if (value === "yesterday") {
    const previous = new Date(today);
    previous.setUTCDate(previous.getUTCDate() - 1);
    return previous.toISOString().slice(0, 10);
  }
  const date = value.replace(/^(\d{2})([-/])(\d{2})\2(\d{4})$/, "$4-$3-$1");
  if (!validExpenseDate(date, today))
    throw new Error("Choose a valid date no later than today. Use DD-MM-YYYY.");
  return date;
}

// Convert the digits directly so large amounts retain their exact paise.
export function expensePaise(value: string) {
  const parts = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!parts) return NaN;
  const amount = Number(parts[1] + (parts[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : NaN;
}

export function expenseReply(
  text: string,
  today: string,
  vouchers: readonly Voucher[] = [],
): Reply {
  const body = text.trim().replace(command, "").trim().replace(/\.$/, "");
  const example = "Try “/expense " + expenseExample + "”.";
  const parts = /^(?:of\s+)?(?:₹|inr|rs\.?)?\s*([\d,]+)(?:\.(\d{1,2}))?\s+(.+)$/i.exec(body);
  if (!parts) throw new Error(example);
  const [, whole, fraction = "", details] = parts;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})$/.test(whole!))
    throw new Error("Check the placement of commas in the amount.");
  const paise = expensePaise(whole!.replaceAll(",", "") + "." + fraction.padEnd(2, "0"));
  if (!Number.isFinite(paise))
    throw new Error("Enter a positive rupee amount with up to two decimal places.");
  const dated = /\s+(?:on\s+)?(today|yesterday|\d{2}[-/]\d{2}[-/]\d{4}|\d{4}-\d{2}-\d{2})$/i.exec(
    details!,
  );
  const date = expenseDate(dated?.[1]?.toLowerCase() ?? "", today);
  const narration = details!.slice(0, dated?.index).trim();
  const method =
    /(?:^|\s)(?:(?:via|in|from|by|using|with)\s+)?(cash|upi|bank(?: transfer)?)(?:$|(?=\s+(?:for|on)\s))/i.exec(
      narration,
    );
  if (!method) throw new Error("Specify cash, bank or UPI. " + example);
  const memo = narration
    .replace(method[0], "")
    .trim()
    .replace(/^(?:for|on)\s+/i, "");
  if (
    !memo ||
    memo.length > 500 ||
    /[\d₹+%?\0]|\b(?:cash|upi|bank|today|yesterday|tomorrow|for|on|last|next)\b/i.test(memo)
  )
    throw new Error("Use one expense, one payment method and a short description. " + example);
  const payment = method[1]!.toLowerCase();
  const cash = payment === "cash" ? "Cash" : "Bank";
  const amount = formatPaise(paise, "csv");
  const normalized = memo.toLowerCase().replace(/\s+/g, " ");
  const match = vouchers.findLast(
    (v) =>
      v.date === date &&
      v.kind === "expense" &&
      !v.reversed &&
      v.memo.trim().toLowerCase().replace(/\s+/g, " ") === normalized &&
      v.lines.some((line) => line.account === cash && line.credit === paise),
  );
  const links: Reply["links"] = [];
  if (match)
    links.push({ label: "Check posted voucher", route: { page: "vouchers", id: match.id } });
  links.push({
    label: "Review in vouchers",
    route: { page: "vouchers", create: true, expense: { amount, cash, memo, date } },
  });
  return {
    text: [
      "Expense suggestion · " + displayDate(date),
      memo + " · " + formatPaise(paise),
      "Debit Expenses · Credit " + cash + (payment === "upi" ? " (UPI)" : ""),
      match
        ? "Possible duplicate. Check the posted expense with the same date, memo, amount and payment account before creating another."
        : "Review and edit the voucher before posting. Nothing has been posted.",
    ].join("\n"),
    links,
  };
}
