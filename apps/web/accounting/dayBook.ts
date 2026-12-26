import type { Advance, AdvanceEvent } from "./advances.ts";
import type { Books, Posting, Route } from "./books.ts";
import { formatPaise } from "./financialStatements.ts";

type Period = { from: string; to: string };
type Ledger = Pick<
  Books,
  "postings" | "invoices" | "payments" | "notes" | "vouchers" | "parties" | "advances"
>;
const voucherTypes = {
  opening: "Opening",
  journal: "Journal",
  expense: "Expense",
  capital: "Capital",
  transfer: "Transfer",
};

export function dayBookPeriods(date: string): Record<string, Period> {
  const monthEnd = new Date(date + "T00:00:00Z");
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const year = Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);
  return {
    Today: { from: date, to: date },
    Month: { from: date.slice(0, 7) + "-01", to: monthEnd.toISOString().slice(0, 10) },
    ["FY " + year + "–" + String(year + 1).slice(-2)]: {
      from: year + "-04-01",
      to: year + 1 + "-03-31",
    },
    "All dates": { from: "", to: "" },
  };
}

function sources(books: Ledger, reversedAdvances: Set<string>) {
  const movements = new Map<string, Advance | AdvanceEvent>();
  for (const advance of books.advances ?? []) {
    movements.set(advance.id, advance);
    for (const event of advance.events) movements.set(event.id, event);
  }
  const vouchers = new Map(books.vouchers.map((v) => [v.id, v]));
  const invoices = new Map(books.invoices.map((i) => [i.id, i]));
  const payments = new Map(books.payments.map((p) => [p.id, p]));
  const notes = new Map(books.notes.map((n) => [n.id, n]));
  const parties = new Map(books.parties.map((p) => [p.id, p.name]));
  // Reversal groups receive fresh IDs. Only the note number survives in the ledger memo.
  const reversedNotes = new Map(books.notes.filter((n) => n.reversed).map((n) => [n.number, n]));
  return (line: Posting, funds: boolean) => {
    const { memo, groupId, invoiceId, voucherId } = line;
    const voucher = voucherId ? vouchers.get(voucherId) : undefined;
    const invoice = invoices.get(invoiceId);
    const payment = payments.get(groupId);
    const reversedNumber = /^Reverse (?:Credit|Debit) note (.+?) · /.exec(memo)?.[1];
    const note =
      notes.get(groupId) ?? (reversedNumber ? reversedNotes.get(reversedNumber) : undefined);
    let source: Route | undefined;
    let type = "Journal";
    let status = "Posted";
    let reference = "";
    if (line.advanceId) {
      const original = line.reversesAdvanceId ?? groupId;
      const movement = movements.get(original);
      source = { page: "advances", id: line.advanceId };
      reference = movement?.reference ?? "";
      if (invoiceId) type = "Advance applied";
      else if (original !== line.advanceId) type = "Advance refund";
      else if (movement && "kind" in movement)
        type = movement.kind === "sale" ? "Customer advance" : "Supplier advance";
      else type = "Advance";
      if (line.reversesAdvanceId) status = "Reversal";
      else if (movement?.reversed || reversedAdvances.has(groupId)) status = "Reversed";
    } else if (voucher) {
      type = voucherTypes[voucher.kind];
      reference = voucher.reference;
      source = { page: "vouchers", id: voucher.id };
      if (groupId !== voucher.id) status = "Reversal";
      else if (voucher.reversed) status = "Reversed";
    } else if (invoice) {
      source = { page: "invoice", id: invoice.id };
      const sale = invoice.kind === "sale";
      if (note?.invoiceId === invoiceId) {
        source = { page: "notes", id: note.id };
        type = note.kind === "credit" ? "Credit note" : "Debit note";
        if (groupId !== note.id) status = "Reversal";
        else if (note.reversed) status = "Reversed";
      } else if (funds) {
        type = sale ? "Receipt" : "Payment";
        reference = payment?.reference ?? "";
        if (memo.startsWith("Reverse ")) status = "Reversal";
        else if (payment?.reversed) status = "Reversed";
      } else {
        type = sale ? "Sale" : "Purchase";
        reference = invoice.reference;
        if (memo.startsWith("Void ")) status = "Void";
        else if (invoice.status === "void") status = "Voided";
      }
    }
    const party = invoice?.party.name ?? parties.get(line.partyId) ?? "";
    return {
      type,
      opening: voucher?.kind === "opening",
      status,
      source,
      reference,
      party,
      memo,
      reason: source?.page === "notes" ? (note?.reason ?? "") : "",
    };
  };
}

function balance() {
  return { opening: 0n, adjustments: 0n, inflow: 0n, outflow: 0n, closing: 0n };
}

export function dayBookReport(books: Ledger, { from, to }: Period) {
  const groups = new Map<string, Posting[]>();
  const balances = { Cash: balance(), Bank: balance() };
  // Reduced reports can omit advance records. Corrections still identify the exact group.
  const reversedAdvances = new Set<string>();
  for (const line of books.postings) {
    if (line.reversesAdvanceId) reversedAdvances.add(line.reversesAdvanceId);
    if (to && line.date > to) continue;
    if (line.date < from) {
      if (line.account === "Cash" || line.account === "Bank")
        balances[line.account].opening += BigInt(line.debit) - BigInt(line.credit);
      continue;
    }
    const group = groups.get(line.groupId);
    if (group) group.push(line);
    else groups.set(line.groupId, [line]);
  }

  const describe = sources(books, reversedAdvances);
  balances.Cash.closing = balances.Cash.opening;
  balances.Bank.closing = balances.Bank.opening;
  // Stable sorting keeps same-day reversals after their original events.
  const rows = [...groups.values()]
    .sort((a, b) => a[0]!.date.localeCompare(b[0]!.date))
    .map((lines) => {
      const first = lines[0]!;
      const info = describe(
        first,
        lines.some((l) => l.account === "Cash" || l.account === "Bank"),
      );
      let debit = 0n,
        credit = 0n;
      const change = { Cash: 0n, Bank: 0n };
      for (const line of lines) {
        const dr = BigInt(line.debit),
          cr = BigInt(line.credit);
        debit += dr;
        credit += cr;
        const account = line.account;
        if (account !== "Cash" && account !== "Bank") continue;
        const b = balances[account];
        change[account] += dr - cr;
        b.closing += dr - cr;
        if (info.opening) b.adjustments += dr - cr;
        else {
          b.inflow += dr;
          b.outflow += cr;
        }
      }
      return {
        ...info,
        id: first.groupId,
        date: first.date,
        lines,
        debit,
        credit,
        change,
        cash: balances.Cash.closing,
        bank: balances.Bank.closing,
      };
    });
  return { balances, rows };
}

export type DayBookEntry = ReturnType<typeof dayBookReport>["rows"][number];

export function entryTotals(rows: DayBookEntry[]) {
  let debit = 0n,
    credit = 0n,
    imbalances = 0;
  for (const row of rows) {
    debit += row.debit;
    credit += row.credit;
    if (row.debit !== row.credit) imbalances++;
  }
  return { debit, credit, imbalances };
}

function dayBookSearchText(row: DayBookEntry) {
  return [
    row.party,
    row.memo,
    row.reason,
    row.reference,
    row.type,
    row.status,
    row.date,
    row.id,
    formatPaise(row.debit, "csv"),
    ...row.lines.map((l) => l.account),
  ]
    .join(" ")
    .toLowerCase();
}

export function filterDayBook(
  rows: DayBookEntry[],
  query: string,
  type: string,
  account: string,
  searchTextCache?: WeakMap<DayBookEntry, string>,
) {
  const term = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (
      type === "Reversals"
        ? row.status !== "Reversal" && row.status !== "Void"
        : type && row.type !== type
    )
      return false;
    if (account && !row.lines.some((l) => l.account === account)) return false;
    if (!term) return true;
    let text = searchTextCache?.get(row);
    if (text === undefined) {
      text = dayBookSearchText(row);
      searchTextCache?.set(row, text);
    }
    return text.includes(term);
  });
}

function cell(value: string | bigint) {
  if (typeof value === "bigint") return formatPaise(value, "csv");
  const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function dayBookCsv(rows: DayBookEntry[], company: string) {
  const data = [
    [
      "Company",
      "Date",
      "Event ID",
      "Type",
      "Status",
      "Party",
      "Memo",
      "Reference",
      "Reason",
      "Account",
      "Debit (INR)",
      "Credit (INR)",
      "Cash after event (INR)",
      "Bank after event (INR)",
    ]
      .map(cell)
      .join(","),
  ];
  for (const row of rows) {
    for (const [i, line] of row.lines.entries()) {
      const last = i === row.lines.length - 1;
      data.push(
        [
          company,
          row.date,
          row.id,
          row.type,
          row.status,
          row.party,
          row.memo,
          row.reference,
          row.reason,
          line.account,
          BigInt(line.debit),
          BigInt(line.credit),
          last ? row.cash : "",
          last ? row.bank : "",
        ]
          .map(cell)
          .join(","),
      );
    }
  }
  return "\ufeff" + data.join("\r\n");
}
