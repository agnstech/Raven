import { DateField } from "./DateField";
import { memo, useDeferredValue, useMemo, useState } from "react";
import { ArrowUpRight, Banknote, ChevronRight, Download, Landmark, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { PagedRegister } from "./PagedRegister";
import { ControlSelect } from "./ControlSelect";
import { displayDate, today, type ScreenProps } from "./books";
import { formatPaise as money } from "./financialStatements";
import {
  dayBookCsv,
  dayBookPeriods,
  dayBookReport,
  entryTotals,
  filterDayBook,
  type DayBookEntry,
} from "./dayBook.ts";
import "./accounts.css";
import "./dayBook.css";

type Report = ReturnType<typeof dayBookReport>;

function Balances({ balances }: Pick<Report, "balances">) {
  const adjustments = !!(balances.Cash.adjustments || balances.Bank.adjustments);
  return (
    <div
      role="region"
      aria-label="Cash and bank balances"
      tabIndex={0}
      className="day-panel overflow-x-auto"
    >
      <table className="day-table" aria-label="Cash and bank balances for the full period">
        <thead>
          <tr>
            <th>Full period</th>
            <th>Opening</th>
            {adjustments && <th>Opening entries</th>}
            <th>Inflow</th>
            <th>Outflow</th>
            <th>Closing</th>
          </tr>
        </thead>
        <tbody>
          {(["Cash", "Bank"] as const).map((account) => {
            const b = balances[account];
            const Icon = account === "Cash" ? Banknote : Landmark;
            return (
              <tr key={account}>
                <td>
                  <span className="flex items-center gap-2 font-medium">
                    <Icon size={16} className="text-muted-foreground" />
                    {account}
                  </span>
                </td>
                <td>{money(b.opening)}</td>
                {adjustments && <td>{money(b.adjustments)}</td>}
                <td className={b.inflow ? "text-gain" : "text-muted-foreground"}>
                  {money(b.inflow)}
                </td>
                <td className={b.outflow ? "text-loss" : "text-muted-foreground"}>
                  {money(b.outflow)}
                </td>
                <td className="text-[15px] font-semibold">{money(b.closing)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="border-t border-border px-3.5 py-2 text-xs text-muted-foreground">
        Inflows and outflows include transfers and reversals for each account. Filters only narrow
        the entry list.
      </p>
    </div>
  );
}

function Running({ label, value, change }: { label: string; value: bigint; change: bigint }) {
  return (
    <span className={change ? "font-medium" : "text-muted-foreground"}>
      <span className="day-mobile-label">{label}</span>
      {money(value)}
      {change !== 0n && (
        <span className={"block text-xs " + (change > 0n ? "text-gain" : "text-loss")}>
          {change > 0n && "+"}
          {money(change)}
        </span>
      )}
    </span>
  );
}

function sourceLabel({ source, type }: DayBookEntry) {
  if (source?.page === "advances") return "Open advance";
  if (source?.page === "notes") return "Open note";
  if (source?.page === "vouchers") return "Open voucher";
  return type === "Purchase" || type === "Payment" ? "Open bill" : "Open invoice";
}

function Entry({ row, go }: { row: DayBookEntry; go: ScreenProps["go"] }) {
  const [open, setOpen] = useState(false);
  const { source, party, memo, reason } = row;
  const reference =
    source?.page === "advances" && memo.endsWith(" · " + row.reference) ? "" : row.reference;
  const detail = [party ? memo : row.lines.map((l) => l.account).join(" · "), reference]
    .filter(Boolean)
    .join(" · ");
  const balanced = row.debit === row.credit;
  return (
    <details className="day-entry" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="day-columns">
        <ChevronRight aria-hidden size={15} className="text-muted-foreground" />
        <span>{displayDate(row.date)}</span>
        <span>
          {row.type}
          {row.status !== "Posted" && <span className="block text-xs text-loss">{row.status}</span>}
        </span>
        <span className="min-w-0">
          <span dir="auto" className="block truncate font-medium">
            {party || memo}
          </span>
          <span dir="auto" className="block truncate text-xs text-muted-foreground">
            {detail}
          </span>
        </span>
        <span className="font-medium">
          <span className="day-mobile-label">Amount</span>
          {balanced ? money(row.debit) : <span className="text-destructive">Imbalance</span>}
        </span>
        <Running label="Cash balance" value={row.cash} change={row.change.Cash} />
        <Running label="Bank balance" value={row.bank} change={row.change.Bank} />
      </summary>
      {open && (
        <div className="day-detail">
          <div className="ac-row mb-2">
            <div className="min-w-0 flex-1 wrap-anywhere">
              {party && (
                <strong className="block">
                  <bdi>{party}</bdi>
                </strong>
              )}
              <bdi>{memo}</bdi>
              {reference && (
                <>
                  {" "}
                  · Ref. <bdi>{reference}</bdi>
                </>
              )}
              {reason && (
                <p dir="auto" className="text-muted-foreground">
                  {reason}
                </p>
              )}
            </div>
            {source && (
              <Button size="compact" variant="outline" onClick={() => go(source)}>
                {sourceLabel(row)} <ArrowUpRight />
              </Button>
            )}
          </div>
          <table className="day-table" aria-label="Ledger postings">
            <thead>
              <tr>
                <th>Ledger</th>
                <th>Debit</th>
                <th>Credit</th>
              </tr>
            </thead>
            <tbody>
              {row.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.account}</td>
                  <td>{line.debit ? money(line.debit) : "—"}</td>
                  <td>{line.credit ? money(line.credit) : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className={balanced ? "text-gain" : "text-destructive"}>
                  {balanced ? "Balanced" : "Out of balance"}
                </td>
                <td>{money(row.debit)}</td>
                <td>{money(row.credit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </details>
  );
}

function download(rows: DayBookEntry[], company: string, from: string, to: string) {
  const url = URL.createObjectURL(
    new Blob([dayBookCsv(rows, company)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "day-book-" + (from || "start") + "-to-" + (to || "end") + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const Entries = memo(function Entries({
  rows,
  go,
}: {
  rows: DayBookEntry[];
  go: ScreenProps["go"];
}) {
  return (
    <div className="day-panel">
      <PagedRegister label="Day book pages" rows={rows}>
        {(visible) => (
          <div
            role="region"
            aria-label="Day book entries"
            tabIndex={0}
            className="scroll-mt-28 overflow-x-auto"
          >
            <div className="day-register">
              <div className="day-columns day-head">
                <span />
                <span>Date</span>
                <span>Type</span>
                <span>Particulars</span>
                <span>Amount</span>
                <span>Cash balance</span>
                <span>Bank balance</span>
              </div>
              {visible.map((row) => (
                <Entry key={row.id} row={row} go={go} />
              ))}
            </div>
          </div>
        )}
      </PagedRegister>
    </div>
  );
});

export function DayBook(p: ScreenProps) {
  const go = useStableCallback(p.go);
  const presets = dayBookPeriods(today());
  const [period, setPeriod] = useState(() => presets.Today!);
  const { from, to } = period;
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [account, setAccount] = useState("");
  const term = query.trim().toLowerCase();
  const search = useDeferredValue(term);
  const pending = term !== search;
  const invalid = !!to && from > to;
  const { postings, invoices, payments, notes, vouchers, parties, advances } = p.books;
  const report = useMemo(
    () =>
      invalid
        ? null
        : {
            ...dayBookReport(
              { postings, invoices, payments, notes, vouchers, parties, advances: advances ?? [] },
              { from, to },
            ),
            searchTextCache: new WeakMap<DayBookEntry, string>(),
          },
    [postings, invoices, payments, notes, vouchers, parties, advances, from, to, invalid],
  );
  const rows = useMemo(() => {
    if (!report) return [];
    return search || type || account
      ? filterDayBook(report.rows, search, type, account, report.searchTextCache)
      : report.rows;
  }, [report, search, type, account]);
  const totals = useMemo(() => entryTotals(rows), [rows]);
  const accounts = useMemo(() => {
    const names = new Set<string>();
    for (const line of postings) names.add(line.account);
    return [...names].sort();
  }, [postings]);
  const filtered = !!(query || type || account);
  return (
    <div className="ac day-book">
      <header className="ac-row">
        <h1>Day Book</h1>
        <Button
          variant="outline"
          disabled={pending || !rows.length}
          onClick={() => download(rows, p.books.company.name, from, to)}
        >
          <Download /> Export CSV
        </Button>
      </header>
      <div className="ac-row">
        <div className="ac-tools">
          <label>
            From{" "}
            <DateField
              type="date"
              value={from}
              max={to}
              onChange={(e) => setPeriod({ from: e.target.value, to })}
            />
          </label>
          <label>
            To{" "}
            <DateField
              type="date"
              value={to}
              min={from}
              onChange={(e) => setPeriod({ from, to: e.target.value })}
            />
          </label>
        </div>
        <div className="ac-tabs" role="group" aria-label="Date presets">
          {Object.entries(presets).map(([label, range]) => (
            <button
              key={label}
              aria-pressed={from === range.from && to === range.to}
              onClick={() => setPeriod(range)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {!report ? (
        <p role="alert">End date must be on or after start date.</p>
      ) : (
        <>
          <details>
            <summary className="cursor-pointer text-sm font-medium tabular-nums">
              Full-period closing balances · Cash {money(report.balances.Cash.closing)} · Bank{" "}
              {money(report.balances.Bank.closing)}
            </summary>
            <Balances balances={report.balances} />
          </details>
          <div className="ac-tools">
            <label className="ac-search">
              <Search size={15} />
              <input
                type="search"
                aria-label="Search entries"
                placeholder="Search party, memo, reference…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <ControlSelect
              aria-label="Entry type"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="">All types</option>
              {[
                "Sale",
                "Purchase",
                "Receipt",
                "Payment",
                "Customer advance",
                "Supplier advance",
                "Advance applied",
                "Advance refund",
                "Credit note",
                "Debit note",
                "Expense",
                "Transfer",
                "Capital",
                "Opening",
                "Journal",
                "Reversals",
              ].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </ControlSelect>
            <ControlSelect
              aria-label="Ledger account"
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            >
              <option value="">All ledgers</option>
              {accounts.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </ControlSelect>
            {filtered && (
              <Button
                variant="ghost-muted"
                size="compact"
                onClick={() => {
                  setQuery("");
                  setType("");
                  setAccount("");
                }}
              >
                Reset filters
              </Button>
            )}
          </div>
          <div className="ac-row" aria-busy={pending}>
            <h2>
              {filtered ? rows.length + " of " : ""}
              {report.rows.length} posted {report.rows.length === 1 ? "entry" : "entries"}
            </h2>
            {rows.length > 0 && (
              <small className="flex flex-wrap gap-x-4">
                <span>
                  Debit <b className="font-medium text-foreground">{money(totals.debit)}</b>
                </span>
                <span>
                  Credit <b className="font-medium text-foreground">{money(totals.credit)}</b>
                </span>
                {totals.imbalances > 0 && (
                  <span role="alert">Out of balance · {totals.imbalances}</span>
                )}
              </small>
            )}
          </div>
          {rows.length ? (
            <Entries key={JSON.stringify([from, to, search, type, account])} rows={rows} go={go} />
          ) : (
            <div className="ac-empty">
              {report.rows.length
                ? "No entries match these filters."
                : "No postings in this period. Try another date range or All dates."}
            </div>
          )}
        </>
      )}
    </div>
  );
}
