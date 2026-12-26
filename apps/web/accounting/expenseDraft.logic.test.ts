// @vitest-environment jsdom
import { expect, it } from "vite-plus/test";
import { expenseExample, expenseReply, isExpenseCommand } from "./expenseDraft";
import { promptFor, type Thread } from "./conversations";
import { blankVoucher, drafts, prepareExpense, readVoucherDraft } from "./voucherDraftStore";
import type { Voucher } from "./vouchers";

const day = "2024-03-01";
function suggestion(command: string) {
  expect(isExpenseCommand(command)).toBe(true);
  const reply = expenseReply(command, day);
  expect(reply.links).toHaveLength(1);
  const route = reply.links[0]!.route;
  if (route.page !== "vouchers" || !route.create) throw new Error("Expected a voucher editor");
  return route.expense;
}

it("prepares a review link with the stated payment method and a fixed date", () => {
  expect(suggestion("/expense " + expenseExample)).toEqual({
    memo: "office supplies",
    date: "2024-02-29",
    amount: "1250.00",
    cash: "Bank",
  });
  expect(suggestion("I spent Rs. 12.5 in cash on tea")).toEqual({
    memo: "tea",
    date: day,
    amount: "12.50",
    cash: "Cash",
  });
  expect(
    suggestion("Record an expense of INR 1,23,456.01 for rent by bank transfer on 28-02-2024."),
  ).toEqual({
    memo: "rent",
    date: "2024-02-28",
    amount: "123456.01",
    cash: "Bank",
  });
  expect(suggestion("Paid ₹90071992547409.91 for fuel via UPI")?.amount).toBe("90071992547409.91");
});

it("rejects ambiguous, invalid and incomplete expense commands locally", () => {
  for (const command of [
    "/expense",
    "Expense ₹0 for tea cash",
    "Expense ₹-90 for milk via upi",
    "Expense 0.001 for milk via upi",
    "Expense 90,00 for milk via upi",
    "Expense 90071992547409.92 for milk via upi",
    "Paid ₹20 for milk",
    "Expense ₹20 for milk in cash and UPI",
    "Expense ₹20 for milk and ₹30 for tea by bank",
    "Expense ₹20 by UPI",
    "Expense ₹20 for milk by UPI on 30-02-2024",
    "Expense ₹20 for milk by UPI on 29/02-2024",
    "Expense ₹20 for milk by UPI on 2024-03-02",
  ]) {
    expect(isExpenseCommand(command)).toBe(true);
    expect(() => expenseReply(command, day), command).toThrow();
  }
  expect(isExpenseCommand("How much have I spent on rent?")).toBe(false);
  expect(isExpenseCommand("Expense report for last month")).toBe(false);
  expect(isExpenseCommand("Invoice ACME for 3 x Soap at 10")).toBe(false);
});

it("points to a possible duplicate without blocking a legitimate second expense", () => {
  const posted: Voucher = {
    kind: "expense",
    date: day,
    id: "first",
    memo: "Office   Supplies",
    reference: "A",
    lines: [
      { account: "Bank", credit: 125000, debit: 0 },
      { account: "Expenses", credit: 0, debit: 125000 },
    ],
  };
  const command = "Expense ₹1250 for office supplies via UPI";
  const reply = expenseReply(command, day, [posted, { ...posted, id: "second", reversed: true }]);
  expect(reply.text).toContain("Possible duplicate");
  expect(reply.links.map((link) => link.route)).toMatchObject([
    { page: "vouchers", id: "first" },
    { page: "vouchers", create: true, expense: { amount: "1250.00" } },
  ]);
  expect(expenseReply(command.replace("UPI", "cash"), day, [posted]).links).toHaveLength(1);
  expect(expenseReply(command, day, [{ ...posted, reversed: true }]).links).toHaveLength(1);
});

it("never replaces an unfinished voucher or leaks a proposal across companies or locks", () => {
  const { expense: _expense, ...olderDraft } = blankVoucher();
  const existing = { ...olderDraft, kind: "journal" as const, memo: "Unfinished journal" };
  drafts.set("A", existing);
  const proposed = suggestion("/expense " + expenseExample)!;
  expect(prepareExpense("A", proposed)).toBe("unfinished");
  expect(drafts.get("A")).toBe(existing);
  expect(readVoucherDraft("A")).toEqual({ ...existing, expense: "Expenses" });
  expect(prepareExpense("B", { ...proposed, date: "2024-02-30" })).toBe("invalid");
  expect(drafts.has("B")).toBe(false);
  expect(prepareExpense("B", proposed)).toBe("prepared");
  expect(readVoucherDraft("B")).toMatchObject({
    ...proposed,
    kind: "expense",
    expense: "Expenses",
    assistant: true,
  });
  window.dispatchEvent(new Event("raven-clear-drafts"));
  expect(drafts.has("A")).toBe(false);
  expect(drafts.has("B")).toBe(false);
});

it("keeps a stored local expense out of later model prompts even without current metadata", () => {
  const question = "/expense ₹300 for a private errand by cash";
  const choice = { provider: "cloud", model: "example", effort: "" };
  const thread: Thread = {
    id: "thread",
    title: "Expenses",
    choice,
    turns: [
      {
        id: "old-turn",
        question,
        answer: expenseReply(question, day),
        revision: 1,
        provider: choice.provider,
        scope: "none",
        via: "On this PC",
      },
    ],
  };
  expect(promptFor(thread, "Help", 1, "none", "")).toBe("Question\nHelp");
});
