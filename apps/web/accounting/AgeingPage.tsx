import { canPost } from "./members";
import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  Download,
  FilePenLine,
  Info,
  ReceiptText,
  Search,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Copy, Initial, Modal, textBox } from "./Common";
import { displayDate, money, today, type Invoice, type ScreenProps } from "./books";
import {
  ageingCsv,
  ageingReport,
  bands,
  reminder,
  type AgeingFilter,
  type AgeingGroup,
} from "./ageing";
import "./accounts.css";
import "./ageing.css";

type Report = ReturnType<typeof ageingReport>;
const colors = ["#68d7aa", "#77aaff", "#eec36a", "#ff915e", "#f47884"];

function download(report: Report) {
  const url = URL.createObjectURL(
    new Blob([ageingCsv(report)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download =
    (report.kind === "sale" ? "receivables" : "payables") + "-ageing-" + report.asOf + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function Breakdown({
  report,
  filtered,
  filter,
  choose,
}: {
  report: Report;
  filtered: boolean;
  filter: AgeingFilter;
  choose: (value: AgeingFilter) => void;
}) {
  return (
    <section className="age-card age-summary" aria-label="Outstanding by days overdue">
      <div className="ac-row">
        <button aria-pressed={filter === "All"} onClick={() => choose("All")}>
          <small>{filtered ? "Matching" : "Total"} outstanding</small>
          <strong>{money(report.total)}</strong>
        </button>
        <button aria-pressed={filter === "Not due"} onClick={() => choose("Not due")}>
          <small>Not due</small>
          <strong>{money(report.amounts[0]!)}</strong>
        </button>
        <button aria-pressed={filter === "Overdue"} onClick={() => choose("Overdue")}>
          <small>Overdue</small>
          <strong className={report.overdue ? "age-late" : ""}>{money(report.overdue)}</strong>
        </button>
      </div>
      <div className="age-bar" aria-hidden="true">
        {report.amounts.map(
          (amount, i) =>
            amount > 0 && (
              <i
                key={bands[i]}
                style={{ background: colors[i], width: (100 * amount) / report.total + "%" }}
              />
            ),
        )}
      </div>
      <div className="age-bands" role="group" aria-label="Filter by days overdue">
        {bands.map((label, i) => (
          <button key={label} aria-pressed={filter === label} onClick={() => choose(label)}>
            <span>
              <i style={{ background: colors[i] }} />
              {label}
            </span>
            <b>{money(report.amounts[i]!)}</b>
          </button>
        ))}
      </div>
    </section>
  );
}

function Detail({
  p,
  group,
  asOf,
  filtered,
}: {
  filtered: boolean;
  p: ScreenProps;
  group: AgeingGroup;
  asOf: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const { party, lines } = group;
  const incoming = lines[0]!.invoice.kind === "sale";
  return (
    <section className="age-card age-detail">
      <header className="ac-row">
        <div>
          <h2>
            <button className="ac-link" onClick={() => p.go({ page: "party", id: party.id })}>
              <bdi>{party.name}</bdi>
              <ArrowUpRight size={15} />
            </button>
          </h2>
          <small>
            {money(group.total)}{" "}
            {group.overdue === group.total
              ? "overdue"
              : group.overdue
                ? "outstanding · " + money(group.overdue) + " overdue"
                : "not overdue"}
          </small>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setDraft(reminder(group, p.books.company.name, asOf, filtered))}
        >
          <FilePenLine /> Draft reminder
        </Button>
      </header>
      {group.amounts.filter(Boolean).length > 1 && (
        <div className="age-split">
          {group.amounts.map(
            (amount, i) =>
              amount > 0 && (
                <span key={bands[i]}>
                  <i style={{ background: colors[i] }} />
                  {bands[i]} <b>{money(amount)}</b>
                </span>
              ),
          )}
        </div>
      )}
      {lines.map(({ invoice, balance, days }) => (
        <div className="age-invoice" key={invoice.id}>
          <div>
            <button className="ac-link" onClick={() => p.go({ page: "invoice", id: invoice.id })}>
              {invoice.number}
            </button>
            {invoice.reference && (
              <small>
                Ref. <bdi>{invoice.reference}</bdi>
              </small>
            )}
            <small>Due {displayDate(invoice.dueDate)}</small>
          </div>
          <div>
            <b>{money(balance)}</b>
            {balance < invoice.total && <small>of {money(invoice.total)}</small>}
            {!!invoice.paid && <small>Paid {money(invoice.paid)}</small>}
            {!!invoice.credited && (
              <small>
                {incoming ? "Credit" : "Debit"} notes {money(invoice.credited)}
              </small>
            )}
            <small className={days ? "age-late" : ""}>
              {days
                ? days + (days === 1 ? " day overdue" : " days overdue")
                : invoice.dueDate === asOf
                  ? "Due today"
                  : "Not due"}
            </small>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={p.busy || !canPost(p.member)}
            onClick={() => p.pay(invoice)}
          >
            {incoming ? "Record receipt" : "Record payment"}
          </Button>
        </div>
      ))}
      {draft !== null && (
        <Modal
          wide
          title={incoming ? "Payment reminder" : "Internal payment reminder"}
          close={() => setDraft(null)}
        >
          <textarea
            aria-label="Reminder draft"
            className={textBox}
            rows={10}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="ac-row mt-3">
            <small>Edit and copy only. Nothing is sent or saved.</small>
            {draft.trim() && <Copy value={draft} />}
          </div>
        </Modal>
      )}
    </section>
  );
}

export function AgeingPage(p: ScreenProps) {
  const [info, setInfo] = useState(false);
  const [kind, setKind] = useState<Invoice["kind"]>("sale");
  const [query, setQuery] = useState("");
  const [selected, select] = useState("");
  const asOf = today();
  const [filter, choose] = useState<AgeingFilter>("All");
  const summary = useMemo(
    () => ageingReport(p.books, kind, asOf, query),
    [p.books, kind, asOf, query],
  );
  const report = useMemo(
    () => (filter === "All" ? summary : ageingReport(p.books, kind, asOf, query, filter)),
    [summary, p.books, kind, asOf, query, filter],
  );
  const active = report.rows.find((group) => group.party.id === selected) ?? report.rows[0];
  const label = kind === "sale" ? "Customers" : "Suppliers";
  const filtered = !!query.trim() || filter !== "All";

  return (
    <div className="ac ageing">
      <header className="ac-row">
        <div>
          <h1>Outstanding balances</h1>
          <small>By due date · As of {displayDate(report.asOf)}</small>
        </div>
        <div className="ac-tools">
          <Button variant="ghost-muted" onClick={() => setInfo(true)}>
            <Info /> More info
          </Button>
          <Button variant="outline" disabled={!active} onClick={() => download(report)}>
            <Download /> Export CSV
          </Button>
        </div>
      </header>
      {info && (
        <Modal title="Outstanding balances" close={() => setInfo(false)}>
          <div className="grid gap-3">
            <p>
              Receivables show what customers owe you. Payables show what you owe suppliers. Only
              issued documents with a remaining balance as of today appear here.
            </p>
            <p>
              Select an amount or age range to filter the list. Search updates the summary. CSV
              exports and reminder drafts use the current filters.
            </p>
            <p>
              Choose a contact to review open items, record a receipt or payment, or draft a
              reminder. Supplier reminders are for internal use.
            </p>
          </div>
        </Modal>
      )}
      <div className="ac-row">
        <div className="ac-tabs" role="group" aria-label="Balance type">
          {(["sale", "purchase"] as const).map((value) => (
            <button
              key={value}
              aria-pressed={kind === value}
              onClick={() => {
                if (kind === value) return;
                setKind(value);
                choose("All");
                setQuery("");
                select("");
              }}
            >
              {value === "sale" ? "Receivables" : "Payables"}
            </button>
          ))}
        </div>
        <label className="ac-search">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search contacts, invoices or references"
            placeholder="Contact, invoice or reference"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <Breakdown report={summary} filtered={!!query.trim()} filter={filter} choose={choose} />
      {filtered && active && (
        <div className="ac-row">
          <small role="status">
            {filter === "All" ? "Matching balances" : filter} · {money(report.total)}
          </small>
          <Button
            size="compact"
            variant="ghost-muted"
            onClick={() => {
              setQuery("");
              choose("All");
            }}
          >
            Reset filters
          </Button>
        </div>
      )}
      {active ? (
        <div className="age-layout">
          <section className="age-card age-contacts">
            <header className="ac-row">
              <h2>
                {label} · {report.rows.length}
              </h2>
              <small>Highest overdue first</small>
            </header>
            <div>
              {report.rows.map(({ party, lines, total, overdue }) => (
                <button
                  key={party.id}
                  aria-pressed={active.party.id === party.id}
                  onClick={() => select(party.id)}
                >
                  <Initial name={party.name} />
                  <span>
                    <bdi>{party.name}</bdi>
                    <small>
                      {lines.length}{" "}
                      {kind === "sale"
                        ? lines.length === 1
                          ? "invoice"
                          : "invoices"
                        : lines.length === 1
                          ? "bill"
                          : "bills"}
                    </small>
                  </span>
                  <span>
                    {money(total)}
                    <small className={overdue ? "age-late" : ""}>
                      {overdue === total
                        ? "All overdue"
                        : overdue
                          ? money(overdue) + " overdue"
                          : "Not overdue"}
                    </small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
          </section>
          <Detail
            filtered={filtered}
            key={kind + active.party.id}
            p={p}
            group={active}
            asOf={report.asOf}
          />
        </div>
      ) : (
        <section className="ac-empty">
          <ReceiptText />
          <h2>
            {filtered
              ? "No matching balances"
              : kind === "sale"
                ? "No outstanding receivables"
                : "No outstanding payables"}
          </h2>
          {filtered ? (
            <Button
              variant="outline"
              onClick={() => {
                setQuery("");
                choose("All");
              }}
            >
              Clear filters
            </Button>
          ) : (
            <p>
              Issued {kind === "sale" ? "sales invoices" : "purchase bills"} with a remaining
              balance will appear here.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
