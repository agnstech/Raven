import type { Books, Payment, Posting } from "./books.ts";

export interface StatementRow {
  date: string;
  description: string;
  reference: string;
  amount: number; // Signed paise, positive when money reaches the company.
}
export interface BankMatch extends StatementRow {
  postingId: string;
  postingIds?: string[]; // Entire batch, including the first line identified by postingId.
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

export function statementPaise(input: string, signed: boolean) {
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
    amount >= 0 &&
    columns.some((name) =>
      /^(?:(?:transaction|txn|entry|amount)?(?:type|direction|sign)|drcr|crdr|debitcredit|creditdebit|dr|cr)(?:indicator|flag|type)?$/.test(
        name.replace(/[^a-z]/g, ""),
      ),
    )
  )
    throw new Error(
      "Separate transaction directions are ambiguous. Export Debit and Credit columns or a signed Amount without a direction column.",
    );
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
      const out = statementPaise(record[debit] ?? "", false);
      const incoming = statementPaise(record[credit] ?? "", false);
      const value = amount >= 0 ? statementPaise(record[amount]!, true) : incoming - out;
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

export interface BankEntry extends Posting {
  allocations?: Posting[];
}

export function matchTarget(entry: BankEntry) {
  return entry.allocations
    ? { postingId: entry.id, postingIds: entry.allocations.map((line) => line.id) }
    : { postingId: entry.id };
}

export function matchedPostingIds(matches: Reconciliation[]) {
  return new Set(matches.flatMap((match) => match.postingIds ?? [match.postingId]));
}

interface BankBatch {
  payments: Map<string, Payment>;
  lines: Posting[];
}

function combineBatch({ payments, lines }: BankBatch): BankEntry | undefined {
  const first = lines[0]!;
  const incoming = first.debit > 0;
  const invoices = new Set<string>();
  if (payments.size !== lines.length) return;
  let total = 0;
  for (const line of lines) {
    const payment = payments.get(line.groupId);
    if (
      !payment ||
      payment.method !== "bank" ||
      payment.date !== first.date ||
      line.date !== first.date ||
      payment.partyId !== first.partyId ||
      line.partyId !== first.partyId ||
      payment.invoiceId !== line.invoiceId ||
      invoices.has(line.invoiceId) ||
      !Number.isSafeInteger(payment.amount) ||
      payment.amount <= 0 ||
      line.debit !== (incoming ? payment.amount : 0) ||
      line.credit !== (incoming ? 0 : payment.amount)
    )
      return;
    invoices.add(line.invoiceId);
    total += payment.amount;
  }
  if (!Number.isSafeInteger(total)) return;
  if (lines.length === 1) return first;
  return {
    ...first,
    memo:
      (incoming ? "Receipt" : "Payment") +
      " · " +
      lines.length +
      (incoming ? " invoices" : " bills"),
    debit: incoming ? total : 0,
    credit: incoming ? 0 : total,
    allocations: lines,
  };
}

type BankSource = Pick<Books, "postings"> & Partial<Pick<Books, "payments">>;

export function bankEntries(books: BankSource) {
  const batches = new Map<string, BankBatch>();
  const byPayment = new Map<string, BankBatch>();
  // Corrections offset a mistake in the books, without moving money. Only
  // suppress linked pairs. Older offsets cannot be identified from amount/date.
  const bank = books.postings.filter((line) => line.account === "Bank");
  const corrected = new Set<string>();
  for (const line of bank) {
    if (line.reversesPaymentId) corrected.add(line.reversesPaymentId);
    if (line.reversesAdvanceId) corrected.add(line.reversesAdvanceId);
  }
  for (const payment of books.payments ?? []) {
    if (!payment.batchId || corrected.has(payment.id)) continue;
    const batch = batches.get(payment.batchId) ?? {
      payments: new Map<string, Payment>(),
      lines: [],
    };
    batch.payments.set(payment.id, payment);
    batches.set(payment.batchId, batch);
    byPayment.set(payment.id, batch);
  }
  for (const line of bank) byPayment.get(line.groupId)?.lines.push(line);

  const entries = new Map<string, BankEntry>();
  for (const line of bank) {
    if (line.reversesPaymentId || line.reversesAdvanceId || corrected.has(line.groupId)) continue;
    const batch = byPayment.get(line.groupId);
    if (batch && line !== batch.lines[0]) continue;
    const entry = batch ? combineBatch(batch) : line;
    if (entry) entries.set(entry.id, entry);
  }
  return entries;
}

export function reviewStatement(
  books: BankSource & Pick<Books, "reconciliations">,
  rows: StatementRow[],
) {
  const saved = new Map(books.reconciliations.map((r) => [statementKey(r), r]));
  const used = matchedPostingIds(books.reconciliations);
  const byId = bankEntries(books);
  const open = Array.from(byId.values()).filter(
    (entry) => !used.has(entry.id) && !entry.allocations?.some((line) => used.has(line.id)),
  );
  const groups = new Map<string, BankEntry[]>();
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
    byId,
    open,
    preview: preview.map(({ row, match, key }) => {
      const candidates = match ? [] : (groups.get(key) ?? []);
      const suggestion =
        counts.get(key) === 1 && candidates.length === 1 ? candidates[0] : undefined;
      return { row, match, candidates, suggestion };
    }),
  };
}

export function exactBankMatches(
  review: ReturnType<typeof reviewStatement>,
  references: ReadonlyMap<string, string>,
  saved: Reconciliation[],
): BankMatch[] {
  const statementRefs = new Map<string, number>();
  const bookRefs = new Map<string, number>();
  const normalize = (value = "") => value.trim().toUpperCase();
  function count(index: Map<string, number>, value: string) {
    if (value) index.set(value, (index.get(value) ?? 0) + 1);
  }
  for (const match of saved) count(statementRefs, normalize(match.reference));
  for (const { row, match } of review.preview) {
    if (!match) count(statementRefs, normalize(row.reference));
  }
  const entryRefs = new Map<string, Set<string>>();
  for (const entry of review.byId.values()) {
    const refs = new Set(
      (entry.allocations ?? [entry])
        .map((line) => normalize(references.get(line.voucherId ?? line.groupId)))
        .filter(Boolean),
    );
    entryRefs.set(entry.id, refs);
    for (const ref of refs) count(bookRefs, ref);
  }
  const matches: BankMatch[] = [];
  for (const { row, suggestion } of review.preview) {
    if (!suggestion || statementError(row)) continue;
    const ref = normalize(row.reference);
    const refs = entryRefs.get(suggestion.id)!;
    const [bookRef] = refs;
    // A reference pointing elsewhere overrides even a unique date and amount.
    if (
      refs.size > 1 ||
      (ref && statementRefs.get(ref) !== 1) ||
      (bookRef && bookRefs.get(bookRef) !== 1) ||
      (ref && bookRef && ref !== bookRef) ||
      (ref && !bookRef && bookRefs.has(ref)) ||
      (bookRef && !ref && statementRefs.has(bookRef))
    )
      continue;
    matches.push({ ...row, ...matchTarget(suggestion) });
  }
  return matches;
}

export function reviewBankReferences(
  review: ReturnType<typeof reviewStatement>,
  references: ReadonlyMap<string, string>,
  saved: Reconciliation[],
) {
  const suggestions = exactBankMatches(review, references, saved);
  const exactIds = new Set(suggestions.map((match) => match.postingId));
  // Only unique date/amount pairs can reach the reference checks. Keep rejected
  // entries available for manual selection without preselecting them.
  const preview = review.preview.map((item) => {
    const checkReference = !!item.suggestion && !exactIds.has(item.suggestion.id);
    return { ...item, checkReference, suggestion: checkReference ? undefined : item.suggestion };
  });
  return { preview, suggestions };
}
