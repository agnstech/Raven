import type { Books, Posting } from "./books.ts";

export interface StatementRow {
  date: string;
  description: string;
  reference: string;
  amount: number; // Signed paise, positive when money reaches the company.
}
export interface BankMatch extends StatementRow {
  postingId: string;
}
export interface Reconciliation extends BankMatch {
  id: string;
}
export type ReconciliationCommand =
  | { type: "reconcileBank"; matches: BankMatch[] }
  | { type: "unreconcileBank"; id: string };

export const maxStatementBytes = 2 * 1024 * 1024;
const maxRows = 5000;

export function statementError(row: StatementRow): string | undefined {
  if (
    typeof row.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
    !Number.isFinite(Date.parse(row.date)) ||
    new Date(row.date).toISOString().slice(0, 10) !== row.date
  )
    return "Enter a valid date in YYYY-MM-DD or DD/MM/YYYY format.";
  if (!Number.isSafeInteger(row.amount) || !row.amount) return "Enter a non-zero amount in paise.";
  if (
    typeof row.description !== "string" ||
    !row.description ||
    row.description.length > 500 ||
    row.description.trim() !== row.description ||
    row.description.includes("\0")
  )
    return "Enter a description of up to 500 characters.";
  if (
    typeof row.reference !== "string" ||
    row.reference.length > 200 ||
    row.reference.trim() !== row.reference ||
    row.reference.includes("\0")
  )
    return "Use a reference of up to 200 characters.";
}

export function statementKey(row: StatementRow) {
  return JSON.stringify([row.date, row.amount, row.description, row.reference]);
}

function csvRecords(text: string) {
  const records: string[][] = [];
  let fields: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (source[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === "," || ch === "\n") {
      fields.push(field.trim());
      field = "";
      closed = false;
      if (fields.length > 100) throw new Error("Use at most 100 CSV columns.");
      if (ch === "\n") {
        if (fields.length > 1 || fields[0]) records.push(fields);
        fields = [];
        if (records.length > maxRows + 1)
          throw new Error("Split the CSV into files of up to 5,000 transactions.");
      }
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (closed || ch === '"')
      throw new Error("Invalid CSV quoting near row " + (records.length + 1) + ".");
    else field += ch;
  }
  if (quoted) throw new Error("Unclosed quote in the CSV.");
  return records;
}

function paise(input: string, signed: boolean) {
  if (!input) return 0;
  if (
    (!signed && /^[+-]/.test(input)) ||
    !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(input)
  )
    throw new Error(
      "Use rupees with at most two decimal places. Debit and Credit must be positive.",
    );
  const [whole, fraction = ""] = input.replaceAll(",", "").split(".");
  const value = Number(whole + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(value)) throw new Error("Amount is too large.");
  return value;
}

export function parseStatement(text: string): StatementRow[] {
  const [headers, ...records] = csvRecords(text);
  const columns = headers?.map((h) => h.toLowerCase()) ?? [];
  const column = (...names: string[]) => {
    const indexes = columns.flatMap((h, i) => (names.includes(h) ? [i] : []));
    if (indexes.length > 1) throw new Error("Use only one " + names[0] + " column.");
    return indexes[0] ?? -1;
  };
  const date = column("date", "transaction date", "txn date");
  const description = column("description", "narration", "particulars");
  const reference = column("reference", "ref", "reference no");
  const debit = column("debit", "withdrawal");
  const credit = column("credit", "deposit");
  const amount = column("amount");
  if (
    date < 0 ||
    description < 0 ||
    (amount < 0 ? debit < 0 || credit < 0 : debit >= 0 || credit >= 0)
  )
    throw new Error(
      "Include Date, Description and either Debit and Credit or a signed Amount column.",
    );
  if (!records.length) throw new Error("Include at least one transaction below the CSV header.");
  const seen = new Set<string>();
  return records.map((record, i) => {
    try {
      if (record.length !== columns.length)
        throw new Error("Column count differs from the header. Quote values containing commas.");
      const out = paise(record[debit] ?? "", false);
      const incoming = paise(record[credit] ?? "", false);
      const value = amount >= 0 ? paise(record[amount]!, true) : incoming - out;
      if (!value || (incoming && out)) throw new Error("Enter one non-zero transaction amount.");
      const row = {
        date: record[date]!.replace(/^(\d{2})([/-])(\d{2})\2(\d{4})$/, "$4-$3-$1"),
        description: record[description]!,
        reference: record[reference] ?? "",
        amount: value,
      };
      const error = statementError(row);
      if (error) throw new Error(error);
      const key = statementKey(row);
      if (seen.has(key))
        throw new Error(
          "Duplicate transaction. Add distinct Reference values for separate payments.",
        );
      seen.add(key);
      return row;
    } catch (error) {
      throw new Error(
        "Row " +
          (i + 2) +
          " · " +
          (error instanceof Error ? error.message : "Invalid transaction."),
        { cause: error },
      );
    }
  });
}

export function reviewStatement(
  books: Pick<Books, "postings" | "reconciliations">,
  rows: StatementRow[],
) {
  const saved = new Map(books.reconciliations.map((r) => [statementKey(r), r]));
  const used = new Set(books.reconciliations.map((r) => r.postingId));
  const open = books.postings.filter((p) => p.account === "Bank" && !used.has(p.id));
  const groups = new Map<string, Posting[]>();
  const counts = new Map<string, number>();
  for (const p of open) {
    const key = p.date + "/" + (p.debit - p.credit);
    const bucket = groups.get(key);
    if (bucket) bucket.push(p);
    else groups.set(key, [p]);
  }
  const preview = rows.map((row) => {
    const match = saved.get(statementKey(row));
    const key = row.date + "/" + row.amount;
    if (!match) counts.set(key, (counts.get(key) ?? 0) + 1);
    return { row, match, key };
  });
  return {
    open,
    preview: preview.map(({ row, match, key }) => {
      const candidates = match ? [] : (groups.get(key) ?? []);
      const suggestion =
        counts.get(key) === 1 && candidates.length === 1 ? candidates[0] : undefined;
      return { row, match, candidates, suggestion };
    }),
  };
}
