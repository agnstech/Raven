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
export const systemAccounts = [
  ...voucherAccounts,
  "Receivables",
  "Payables",
  "Sales",
  "Purchases",
  "Input tax",
  "Output tax",
] as const;
export const accountGroups = [
  "Expenses",
  "Other income",
  "Other assets",
  "Other liabilities",
  "Capital",
] as const;
export type AccountGroup = (typeof accountGroups)[number];
export interface CustomAccount {
  id: string;
  name: string;
  group: AccountGroup;
  archived?: boolean;
}
// Names are immutable ledger keys. Archiving an account keeps prior postings readable.
export type VoucherAccount = string;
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
export const openingAccounts = Object.keys(openingSides);

export function openingSide(account: VoucherAccount, customAccounts: CustomAccount[] = []) {
  const key = customAccounts.find((item) => item.name === account)?.group ?? account;
  return Object.hasOwn(openingSides, key)
    ? openingSides[key as keyof typeof openingSides]
    : undefined;
}

export function activeOpening(vouchers: Voucher[], account: VoucherAccount) {
  return vouchers.find(
    (v) => v.kind === "opening" && !v.reversed && v.lines.some((line) => line.account === account),
  );
}
