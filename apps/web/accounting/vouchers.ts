export const journalAccounts = [
  "Cash",
  "Bank",
  "Expenses",
  "Capital",
  "Other income",
  "Other assets",
  "Other liabilities",
] as const;
export const voucherAccounts = [...journalAccounts, "Opening equity"] as const;
export type VoucherAccount = (typeof voucherAccounts)[number];
export type VoucherKind = "expense" | "transfer" | "capital" | "opening" | "journal";

export interface VoucherLine {
  account: VoucherAccount;
  debit: number; // paise
  credit: number; // paise
}

export interface Voucher {
  id: string;
  kind: VoucherKind;
  date: string;
  memo: string;
  reference: string;
  lines: VoucherLine[];
  reversed?: boolean;
}

export type VoucherInput = Omit<Voucher, "id" | "reversed">;
export type VoucherCommand =
  | { type: "postVoucher"; voucher: VoucherInput }
  | { type: "reverseVoucher"; id: string };

const openingSides = {
  Cash: "debit",
  Bank: "debit",
  "Other assets": "debit",
  "Other liabilities": "credit",
  Capital: "credit",
} as const satisfies Partial<Record<VoucherAccount, "debit" | "credit">>;
export type OpeningAccount = keyof typeof openingSides;
export const openingAccounts = Object.keys(openingSides) as OpeningAccount[];

export function openingSide(account: VoucherAccount) {
  return Object.hasOwn(openingSides, account) ? openingSides[account as OpeningAccount] : undefined;
}

export function activeOpening(vouchers: Voucher[], account: VoucherAccount) {
  return vouchers.find(
    (v) => v.kind === "opening" && !v.reversed && v.lines.some((line) => line.account === account),
  );
}
