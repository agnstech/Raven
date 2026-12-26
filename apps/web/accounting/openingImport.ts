import type { Books } from "./books.ts";
import { activeOpening, openingSide, systemAccounts, type VoucherLine } from "./vouchers.ts";

export const openingSample = "Account,Debit,Credit\r\nCash,2500.00,\r\nCapital,,2500.00\r\n";

type OpeningRow = VoucherLine & { line: number; error?: string };

// Ledger names cannot contain line breaks. Keep each record on one physical line.
function fields(record: string, line: number) {
  const field = /(?:[ \t]*"((?:[^"]|"")*)"[ \t]*|([^",]*))(,|$)/y;
  const cells: string[] = [];
  for (let i = 0; i < 3; i++) {
    const match = field.exec(record);
    if (!match) throw new Error(`Check the CSV quotes on line ${line}.`);
    if ((match[3] === ",") !== i < 2)
      throw new Error(`Line ${line} needs three columns. Quote values containing commas.`);
    cells.push((match[1]?.replaceAll('""', '"') ?? match[2]!).trim());
  }
  return cells;
}

function paise(input: string): number | string {
  if (!input) return 0;
  if (/^[=+@-]/.test(input)) return "Remove signs and formulas. Use an unsigned amount.";
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(input))
    return "Enter rupees with up to two decimal places. Check any grouping commas.";
  const [whole, fraction = ""] = input.replaceAll(",", "").split(".");
  const value = Number(whole + fraction.padEnd(2, "0"));
  return Number.isSafeInteger(value) ? value : "Amount is too large.";
}

export function previewOpenings(text: string, books: Pick<Books, "customAccounts" | "vouchers">) {
  if (text.includes("\0") || text.includes("\uFFFD"))
    throw new Error("Save the file as UTF-8 CSV and try again.");

  const names = new Map<string, string>(systemAccounts.map((name) => [name.toUpperCase(), name]));
  const archived = new Set<string>();
  for (const { name, archived: inactive } of books.customAccounts ?? []) {
    names.set(name.toUpperCase(), name);
    if (inactive) archived.add(name);
  }
  const rows: OpeningRow[] = [];
  const seen = new Map<string, OpeningRow>();
  let header = false;
  for (const [index, record] of text
    .replace(/^\uFEFF/, "")
    .split(/\r\n?|\n/)
    .entries()) {
    if (!record.trim()) continue;
    const line = index + 1;
    const cells = fields(record, line);
    if (!header) {
      if (cells.join(",").toLowerCase() !== "account,debit,credit")
        throw new Error("Use the CSV header Account,Debit,Credit in that order.");
      header = true;
      continue;
    }
    if (rows.length === 500) throw new Error("Import up to 500 opening balances per file.");
    const name = cells[0]!.normalize("NFKC").replace(/ +/g, " ");
    const account = names.get(name.toUpperCase());
    const debit = paise(cells[1]!);
    const credit = paise(cells[2]!);
    const row: OpeningRow = {
      line,
      account: account ?? name,
      debit: typeof debit === "number" ? debit : 0,
      credit: typeof credit === "number" ? credit : 0,
    };
    rows.push(row);

    if (!name) row.error = "Enter an account name.";
    else if (/^[=+@-]/.test(name)) row.error = "Use a plain account name without formulas.";
    else if (!account) row.error = "Unknown account. Choose an existing ledger.";
    else if (archived.has(account)) row.error = "Restore this archived account before importing.";
    else {
      const side = openingSide(account, books.customAccounts);
      const previous = seen.get(account);
      if (!side) row.error = "Only asset, liability and capital accounts can have openings.";
      else if (previous) {
        previous.error = `Duplicate account on line ${line}.`;
        row.error = `Duplicate account on line ${previous.line}.`;
      } else if (activeOpening(books.vouchers, account))
        row.error = "This account already has an opening balance. Reverse it before replacing it.";
      else if (typeof debit === "string") row.error = `Debit — ${debit}`;
      else if (typeof credit === "string") row.error = `Credit — ${credit}`;
      else if (debit > 0 === credit > 0)
        row.error = "Enter one positive amount in Debit or Credit.";
      else if (!row[side]) row.error = `Enter this account's opening balance as a ${side}.`;
      if (!previous) seen.set(account, row);
    }
  }
  if (!rows.length)
    throw new Error("Include the Account,Debit,Credit header and at least one balance.");

  let totalDebit = 0n;
  let totalCredit = 0n;
  for (const row of rows) {
    if (row.error) continue;
    totalDebit += BigInt(row.debit);
    totalCredit += BigInt(row.credit);
  }
  return { rows, totalDebit, totalCredit };
}
