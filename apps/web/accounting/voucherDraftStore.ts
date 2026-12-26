import { today, type Route } from "./books";
import { createDraftStore } from "./draftStore";
import { expensePaise, validExpenseDate } from "./expenseDraft";
import type { VoucherKind, VoucherAccount } from "./vouchers";

export type DraftLine = {
  key: number;
  account: VoucherAccount;
  debit: string;
  credit: string;
};
export type VoucherDraft = {
  kind: VoucherKind;
  date: string;
  cash: "Cash" | "Bank";
  opening: VoucherAccount;
  expense: VoucherAccount;
  amount: string;
  memo: string;
  reference: string;
  rows: DraftLine[];
  assistant?: true;
};
export const drafts = createDraftStore<
  Omit<VoucherDraft, "expense"> & { expense?: VoucherAccount }
>();

export function readVoucherDraft(companyId: string): VoucherDraft {
  const draft = drafts.get(companyId);
  if (!draft) return blankVoucher();
  return { ...draft, expense: draft.expense ?? "Expenses" };
}

export function blankVoucher(): VoucherDraft {
  return {
    kind: "expense",
    date: today(),
    cash: "Cash",
    opening: "Cash",
    expense: "Expenses",
    amount: "",
    memo: "",
    reference: "",
    rows: [
      { key: 0, account: "Expenses", debit: "", credit: "" },
      { key: 1, account: "Bank", debit: "", credit: "" },
    ],
  };
}

export function prepareExpense(
  companyId: string,
  expense: NonNullable<Extract<Route, { page: "vouchers" }>["expense"]>,
) {
  if (drafts.has(companyId)) return "unfinished";
  // Suggestions can be reopened from older chat history. Validate the stored fields.
  const { cash, memo, date, amount } = expense;
  if (
    (cash !== "Cash" && cash !== "Bank") ||
    typeof memo !== "string" ||
    !memo.trim() ||
    memo.length > 500 ||
    memo.includes("\0") ||
    typeof date !== "string" ||
    !validExpenseDate(date, today()) ||
    typeof amount !== "string" ||
    !Number.isFinite(expensePaise(amount))
  )
    return "invalid";
  drafts.set(companyId, { ...blankVoucher(), cash, memo, date, amount, assistant: true });
  return "prepared";
}
