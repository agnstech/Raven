import * as NodeCrypto from "node:crypto";
import { today, type Books, type Posting } from "../books.ts";
import {
  activeOpening,
  openingSide,
  voucherAccounts,
  type CustomAccount,
  type Voucher,
  type VoucherAccount,
  type VoucherCommand,
  type VoucherInput,
  type VoucherLine,
} from "../vouchers.ts";
import { Problem } from "./ledger.ts";

type VoucherHistory = Pick<Books, "vouchers" | "customAccounts">;

function validateLines(input: VoucherLine[], custom: CustomAccount[] = []) {
  const valid = new Set<string>(voucherAccounts);
  for (const account of custom) if (!account.archived) valid.add(account.name);
  if (!Array.isArray(input) || input.length < 2 || input.length > valid.size)
    throw new Problem("Enter at least two lines and use each account only once.");

  const lines: VoucherLine[] = [];
  const accounts = new Set<VoucherAccount>();
  let debits = 0;
  let credits = 0;
  for (const line of input) {
    if (!line || !valid.has(line.account)) throw new Problem("Choose a valid voucher account.");
    const { account, debit, credit } = line;
    if (accounts.has(account)) throw new Problem("Use each account only once per voucher.");
    if (
      !Number.isSafeInteger(debit) ||
      !Number.isSafeInteger(credit) ||
      !((debit > 0 && credit === 0) || (credit > 0 && debit === 0))
    )
      throw new Problem("Enter a positive debit or credit in whole paise on each line.");
    accounts.add(account);
    debits += debit;
    credits += credit;
    lines.push({ account, debit, credit });
  }
  if (!Number.isSafeInteger(debits) || !Number.isSafeInteger(credits))
    throw new Problem("Voucher total is too large.");
  if (debits !== credits) throw new Problem("Total debits and credits must match.");
  return lines;
}

function validateOpening(books: VoucherHistory, lines: VoucherLine[]) {
  const line = lines.find((item) => item.account !== "Opening equity");
  if (lines.length !== 2 || !line || !lines.some((item) => item.account === "Opening equity"))
    throw new Problem("Balance one opening account against Opening equity.");
  const side = openingSide(line.account, books.customAccounts);
  if (!side || !line[side])
    throw new Problem("Debit opening assets or credit opening liabilities and capital.");
  if (activeOpening(books.vouchers, line.account))
    throw new Problem(
      `${line.account} already has an opening balance. Reverse it before replacing it.`,
    );
}

function validateKind(books: VoucherHistory, kind: VoucherInput["kind"], lines: VoucherLine[]) {
  const debit = lines.find((line) => line.debit)?.account;
  const credit = lines.find((line) => line.credit)?.account;
  const toFunds = debit === "Cash" || debit === "Bank";
  const fromFunds = credit === "Cash" || credit === "Bank";
  switch (kind) {
    case "expense":
      if (
        lines.length !== 2 ||
        !fromFunds ||
        (debit !== "Expenses" &&
          !books.customAccounts?.some((item) => item.name === debit && item.group === "Expenses"))
      )
        throw new Problem("Debit an expense account and credit Cash or Bank.");
      break;
    case "transfer":
      if (lines.length !== 2 || !toFunds || !fromFunds)
        throw new Problem("Transfer between Cash and Bank.");
      break;
    case "capital":
      if (lines.length !== 2 || !toFunds || credit !== "Capital")
        throw new Problem("Debit Cash or Bank and credit Capital.");
      break;
    case "opening":
      validateOpening(books, lines);
      break;
    case "journal":
      if (lines.some((line) => line.account === "Opening equity"))
        throw new Problem("Use an opening balance voucher for Opening equity.");
      break;
    default:
      throw new Problem("Invalid voucher kind.");
  }
}

function createVoucher(books: VoucherHistory, input: VoucherInput): Voucher {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Problem("Invalid voucher.");
  const { kind, date, memo, reference } = input;
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date.startsWith("0000") ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Problem("Invalid voucher date.");
  if (date > today()) throw new Problem("A voucher cannot be in the future.");
  if (typeof memo !== "string" || !memo.trim() || memo.length > 500 || memo.includes("\0"))
    throw new Problem("Enter a memo of up to 500 characters.");
  if (typeof reference !== "string" || reference.length > 200 || reference.includes("\0"))
    throw new Problem("Enter a reference of up to 200 characters or leave it blank.");
  const lines = validateLines(input.lines, books.customAccounts);
  validateKind(books, kind, lines);
  return {
    id: NodeCrypto.randomUUID(),
    kind,
    date,
    memo: memo.trim(),
    reference: reference.trim(),
    lines,
  };
}

export function applyVoucher(
  books: VoucherHistory,
  c: VoucherCommand,
): { voucher: Voucher; postings: Posting[] } {
  let voucher: Voucher;
  if (c.type === "reverseVoucher") {
    const original = books.vouchers.find((v) => v.id === c.id);
    if (!original) throw new Problem("Voucher not found.", 404);
    if (original.reversed) throw new Problem("This voucher has already been reversed.");
    voucher = { ...original, reversed: true };
  } else if (c.type === "postVoucher") {
    voucher = createVoucher(books, c.voucher);
  } else {
    throw new Problem("Invalid voucher command.");
  }
  const groupId = voucher.reversed ? NodeCrypto.randomUUID() : voucher.id;
  const groups = new Map(books.customAccounts?.map((item) => [item.name, item.group]));
  const postings = voucher.lines.map(({ account, debit, credit }) => ({
    id: NodeCrypto.randomUUID(),
    groupId,
    voucherId: voucher.id,
    invoiceId: "",
    partyId: "",
    date: voucher.date,
    memo: voucher.reversed ? "Reverse " + voucher.memo : voucher.memo,
    account,
    ...(groups.has(account) ? { accountGroup: groups.get(account)! } : {}),
    debit: voucher.reversed ? credit : debit,
    credit: voucher.reversed ? debit : credit,
  }));
  return { voucher, postings };
}
