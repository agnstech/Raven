import { PortalStep } from "./PortalStep";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  Plus,
  FileText,
  ReceiptText,
  ArrowDownLeft,
  Wallet,
  Clock3,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  FilePenLine,
  UserRoundPlus,
  ScrollText,
} from "lucide-react";
import { InlineButton } from "~/components/ui/button";
import { today, displayDate, money, type ScreenProps, type Invoice } from "./books";
import { reviewExpenses, type ExpenseFinding } from "./expenseReview";
import { formatPaise, invoiceSummary, netTotal, outstanding, sumOpen } from "./financialStatements";
import { Badge, Initial } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { cashData } from "./cashMovement";
import { PagedRegister } from "./PagedRegister";
import {
  filterRecentTransactions,
  orderRecentTransactions,
  recentFilters,
  type RecentFilter,
  type RecentTransaction,
} from "./recentTransactions";
import type { Voucher } from "./vouchers";
import "./dashboard.css";
import "./expenseReview.css";

const months = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
const fy = (day: string) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
const short = (value: number) =>
  value === 0
    ? "₹0"
    : value >= 10000000
      ? "₹" + Number((value / 10000000).toFixed(2)) + "L"
      : value >= 100000
        ? "₹" + Number((value / 100000).toFixed(1)) + "k"
        : money(value);
const colors = ["#dc4818", "#ed76aa", "#70a5ff"];
const salesLabels = ["Settled", "Not yet overdue", "Overdue"];
function SalesChart({ docs, select }: { docs: Invoice[]; select: (month: string) => void }) {
  const now = today(),
    current = fy(now);
  const [year, choose] = useState(current);
  const [hover, focus] = useState<{ month: string; part: number }>();
  const { years, rows } = useMemo(() => {
    const years = new Set([current, current - 1]);
    const groups = new Map<string, Invoice[]>();
    for (const doc of docs) {
      const start = fy(doc.date);
      years.add(start);
      if (start !== year) continue;
      const month = doc.date.slice(0, 7);
      const group = groups.get(month);
      if (group) group.push(doc);
      else groups.set(month, [doc]);
    }
    const rows = months.map((name, index) => {
      const month =
        year + (index >= 9 ? 1 : 0) + "-" + String(((index + 3) % 12) + 1).padStart(2, "0");
      const items = groups.get(month) ?? [];
      const { net, paid, open, overdue } = invoiceSummary(items, now);
      return {
        name,
        index,
        month,
        count: items.length,
        amount: net,
        values: [paid, open - overdue, overdue],
      };
    });
    return { years: Array.from(years).sort((a, b) => b - a), rows };
  }, [docs, current, year, now]);
  const peak = Math.max(0, ...rows.map((r) => r.amount));
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, peak / 4)));
  const step = Math.max(1, Math.ceil(peak / 4 / unit) * unit);
  const point = rows.find((r) => r.month === hover?.month);
  const part = hover?.part ?? -1;
  const highlighted = point?.values[part];
  const visible = point !== undefined;
  useEffect(() => {
    if (!visible) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape") focus(undefined);
    }
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [visible]);
  function inspect(month: string, part: number) {
    focus((current) =>
      current?.month === month && current.part === part ? current : { month, part },
    );
  }

  return (
    <section className="surface plot-card">
      <header>
        <div>
          <h2>Sales by invoice month · incl. GST</h2>
          <div className="legend">
            {salesLabels.map((label, i) => (
              <span key={label} data-highlight={part === i || undefined}>
                <i style={{ background: colors[i] }} />
                {label}
              </span>
            ))}
          </div>
        </div>
        <label className="year">
          <CalendarDays size={14} />
          FY {year}–{String(year + 1).slice(-2)} <ChevronDown size={13} />
          <ControlSelect
            aria-label="Sales financial year"
            value={year}
            onChange={(e) => {
              focus(undefined);
              choose(Number(e.target.value));
              select("");
            }}
          >
            {years.map((y) => (
              <option value={y} key={y}>
                FY {y}–{String(y + 1).slice(-2)}
              </option>
            ))}
          </ControlSelect>
        </label>
      </header>
      <div
        className="plot"
        style={{ marginTop: peak ? Math.max(26, 71 - (1 - peak / (step * 4)) * 136) : undefined }}
        onPointerLeave={() => focus(undefined)}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="grid-line" style={{ bottom: i * 25 + "%" }}>
            <span>{peak || !i ? short(step * i) : ""}</span>
          </div>
        ))}
        {rows.map((r) => (
          <button
            key={r.month}
            className="month"
            aria-label={r.name + " net sales " + money(r.amount)}
            aria-description={salesLabels
              .map((label, i) => label + " " + money(r.values[i]!))
              .join(", ")}
            data-highlight={point === r || undefined}
            onFocus={() => inspect(r.month, -1)}
            onPointerOver={(e) => {
              if (e.pointerType !== "touch") {
                const segment = e.target instanceof HTMLElement ? e.target.dataset.part : undefined;
                inspect(r.month, segment === undefined ? -1 : Number(segment));
              }
            }}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              const choices = [-1, ...r.values.flatMap((value, i) => (value > 0 ? [i] : []))];
              const pos = point === r ? choices.indexOf(part) : 0;
              inspect(
                r.month,
                choices[(pos + choices.length + (e.key === "ArrowUp" ? 1 : -1)) % choices.length]!,
              );
            }}
            onBlur={() => focus(undefined)}
            onClick={() => {
              focus(undefined);
              select(r.month);
            }}
          >
            <div className="column">
              {r.values.map(
                (v, i) =>
                  v > 0 && (
                    <i
                      key={colors[i]}
                      data-part={i}
                      data-active={(point === r && part === i) || undefined}
                      style={{ height: (100 * v) / (step * 4) + "%", background: colors[i] }}
                    />
                  ),
              )}
            </div>
            <span>{r.name}</span>
          </button>
        ))}
        {!peak && (
          <div className="plot-empty">
            <ChartNoAxesCombined size={20} />
            No net sales in this financial year
          </div>
        )}
        {point && !!peak && (
          <div
            className="plot-info"
            role="tooltip"
            style={{
              left: `clamp(min(50%, 94px),${((point.index + 0.5) * 100) / 12}%,max(50%, 100% - 94px))`,
              bottom: `calc(${(point.amount * 100) / (step * 4)}% + 9px)`,
            }}
          >
            {highlighted !== undefined ? (
              <>
                <span>
                  <i style={{ background: colors[part] }} />
                  {point.name} · {salesLabels[part]}
                </span>
                <strong>
                  <b>{money(highlighted)}</b>
                  <small>
                    {Math.round((highlighted * 100) / point.amount)}% of {point.name}
                  </small>
                </strong>
              </>
            ) : (
              <>
                <span>
                  {point.name} {point.month.slice(0, 4)} · Net sales
                </span>
                <strong>
                  <b>{money(point.amount)}</b>
                  <small>
                    {point.count} {point.count === 1 ? "invoice" : "invoices"}
                  </small>
                </strong>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
function GettingStarted({ books, go, editParty, member }: ScreenProps) {
  const canPost = !member || member.role === "accountant";
  const count = books.parties.length;
  const draft = books.invoices.findLast((doc) => doc.status === "draft");
  const purchase = draft
    ? draft.kind === "purchase"
    : count > 0 && books.parties.every((party) => party.role === "supplier");
  const noun = purchase ? "bill" : "invoice";
  const steps = [
    {
      visible: !member,
      label: "Company created",
      detail: books.company.name,
      done: true,
      icon: Check,
      open: () => go({ page: "settings", section: "company" }),
    },
    {
      visible: canPost,
      label: count ? `${count} contact${count === 1 ? "" : "s"} added` : "Add a contact",
      detail: count ? "Manage contacts" : "Customer or supplier",
      done: count > 0,
      icon: count ? Check : UserRoundPlus,
      open: () => (count ? go({ page: "contacts" }) : editParty()),
    },
    {
      visible: true,
      label: draft
        ? `Continue draft ${noun}`
        : purchase
          ? "Add your first bill"
          : "Create an invoice",
      detail: draft ? draft.party.name : purchase ? "Record a purchase" : "Record your first sale",
      done: false,
      icon: FileText,
      open: () =>
        go(
          draft
            ? { page: "compose", kind: draft.kind, id: draft.id }
            : { page: "compose", kind: purchase ? "purchase" : "sale" },
        ),
    },
  ].filter((step) => step.visible);
  const quotes = books.quotations.length;
  return (
    <section className="surface company-checklist">
      <header>
        <h2>Get started</h2>
        <small>
          {steps.filter((step) => step.done).length} of {steps.length} done
        </small>
      </header>
      <ol>
        {steps.map(({ label, detail, done, icon: Icon, open }) => (
          <li key={label}>
            <button className="setup-action" onClick={open} data-complete={done}>
              <span className="setup-icon">
                <Icon size={15} />
              </span>
              <span>
                {label}
                <small dir="auto">{detail}</small>
              </span>
              <ChevronRight size={14} />
            </button>
          </li>
        ))}
      </ol>
      {(quotes > 0 || canPost) && (
        <footer>
          <button
            className="setup-action"
            onClick={() =>
              go(quotes ? { page: "quotations" } : { page: "quotations", create: true })
            }
          >
            <FilePenLine size={15} />
            {quotes ? "View quotations" : "Create a quotation"}
            <ArrowUpRight size={14} />
          </button>
        </footer>
      )}
    </section>
  );
}

function Receivables({ p, docs }: { p: ScreenProps; docs: Invoice[] }) {
  if (
    p.member?.role !== "viewer" &&
    !p.books.vouchers.length &&
    p.books.invoices.every((doc) => doc.status === "draft")
  )
    return <GettingStarted {...p} />;
  const map = new Map<string, number>();
  for (const d of docs)
    if (outstanding(d)) map.set(d.partyId, (map.get(d.partyId) ?? 0) + outstanding(d));
  const top = Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  const total = sumOpen(docs);
  const next = docs
    .filter((d) => outstanding(d))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  return (
    <section className="surface balances">
      <header>
        <h2>Top receivables</h2>
        <button
          aria-label="Open receivables"
          onClick={() => p.go({ page: "sales", filter: "Open" })}
        >
          <ArrowUpRight size={16} />
        </button>
      </header>
      <div className="big">
        {money(total)}{" "}
        <small>
          {map.size} customer{map.size === 1 ? "" : "s"}
        </small>
      </div>
      {top.map(([id, value], i) => (
        <button key={id} className="party-strip" onClick={() => p.go({ page: "party", id })}>
          <div>
            <span>{p.books.parties.find((x) => x.id === id)?.name}</span>
            <b>{money(value)}</b>
          </div>
          <div className="track">
            <i style={{ width: (value / total) * 100 + "%", background: colors[i] }} />
          </div>
        </button>
      ))}
      {next ? (
        <button className="next-due" onClick={() => p.go({ page: "invoice", id: next.id })}>
          <Clock3 size={17} />
          <div>
            {next.dueDate < today() ? "Oldest overdue" : "Next due"} · {money(outstanding(next))}
            <small>
              {next.number} · {displayDate(next.dueDate)}
            </small>
          </div>
          <ArrowUpRight size={14} />
        </button>
      ) : (
        <p>There are no outstanding customer invoices.</p>
      )}
    </section>
  );
}
const recentPreviewSize = 7;

function Recent({ p, month, clear }: { p: ScreenProps; month: string; clear: () => void }) {
  const [filter, choose] = useState<RecentFilter>("All");
  const [all, show] = useState(false);
  const { audit, invoices, notes, vouchers } = p.books;
  // Include one extra match so the preview knows when to offer View all.
  const preview = !all && !month && filter === "All" ? recentPreviewSize + 1 : undefined;
  const ordered = useMemo(
    () => orderRecentTransactions(invoices, vouchers, notes, audit, preview),
    [invoices, vouchers, notes, audit, preview],
  );
  const invoiceById = useMemo(() => new Map(invoices.map((d) => [d.id, d])), [invoices]);
  const asOf = filter === "Overdue" && !month ? today() : "";
  const rows = useMemo(
    () => filterRecentTransactions(ordered, filter, month, asOf),
    [ordered, filter, month, asOf],
  );
  const canExpand = rows.length > recentPreviewSize;
  const expanded = canExpand && all;
  return (
    <section className="surface transactions" id="recent-docs">
      <header>
        <div>
          <h2>
            {month
              ? "Sales · " +
                new Date(month + "-01T12:00:00").toLocaleDateString("en-GB", {
                  month: "long",
                  year: "numeric",
                })
              : "Recent transactions"}
          </h2>
          <p>
            {month ? "Issued invoices after credit notes" : "Invoices, bills, notes and vouchers"}
          </p>
        </div>
        <div className="filters">
          {month ? (
            <button onClick={clear}>Clear month</button>
          ) : (
            <div role="group" aria-label="Recent transaction filter">
              {recentFilters.map((k) => (
                <button
                  key={k}
                  aria-pressed={k === filter}
                  onClick={() => {
                    choose(k);
                    show(false);
                  }}
                >
                  {k}
                </button>
              ))}
            </div>
          )}
          {canExpand && (
            <button
              aria-controls="recent-transaction-rows"
              aria-expanded={expanded}
              onClick={() => show(!all)}
            >
              {expanded ? "Show less" : "View all"}
            </button>
          )}
        </div>
      </header>
      <div id="recent-transaction-rows">
        {expanded ? (
          <PagedRegister key={month} rows={rows} label="Recent transaction pages">
            {(visible) => (
              <RecentRows rows={visible} invoices={invoiceById} month={month} go={p.go} />
            )}
          </PagedRegister>
        ) : (
          <RecentRows
            rows={rows.slice(0, recentPreviewSize)}
            invoices={invoiceById}
            month={month}
            go={p.go}
          />
        )}
        {!rows.length && (
          <p className="empty-list">
            {invoices.length || vouchers.length
              ? "No matching transactions."
              : "Your invoices, bills and vouchers will appear here."}
          </p>
        )}
      </div>
    </section>
  );
}
function RecentRows({
  rows,
  invoices,
  month,
  go,
}: {
  rows: RecentTransaction[];
  invoices: ReadonlyMap<string, Invoice>;
  month: string;
  go: ScreenProps["go"];
}) {
  return (
    <>
      <div className="tx-row tx-head">
        {[
          "Document",
          "Contact or memo",
          month ? "Net amount" : "Amount",
          "Type",
          "Due date",
          "Status",
          "Date",
        ].map((k) => (
          <span key={k}>{k}</span>
        ))}
      </div>
      {rows.map((d) =>
        "invoiceId" in d ? (
          <button key={d.id} className="tx-row" onClick={() => go({ page: "notes", id: d.id })}>
            <span>{d.number}</span>
            <span>
              <b>{invoices.get(d.invoiceId)?.party.name}</b>
            </span>
            <span className={d.reversed ? "line-through" : undefined}>{money(-d.total)}</span>
            <span>{d.kind === "credit" ? "Credit note" : "Debit note"}</span>
            <span>—</span>
            <span>
              <span className={d.reversed ? "text-muted-foreground" : "text-gain"}>
                {d.reversed ? "Reversed" : "Posted"}
              </span>
            </span>
            <span>{displayDate(d.date)}</span>
          </button>
        ) : "lines" in d ? (
          <button key={d.id} className="tx-row" onClick={() => go({ page: "vouchers", id: d.id })}>
            <span>
              <b>{d.reference || "Voucher"}</b>
            </span>
            <span>
              <Initial name={d.memo} />
              <b>{d.memo}</b>
            </span>
            <span>{money(d.lines.reduce((sum, l) => sum + l.debit, 0))}</span>
            <span className="capitalize">
              <ScrollText size={13} />
              {d.kind}
            </span>
            <span>—</span>
            <span>
              <span className={d.reversed ? "text-muted-foreground" : "text-gain"}>
                {d.reversed ? "Reversed" : "Posted"}
              </span>
            </span>
            <span>{displayDate(d.date)}</span>
          </button>
        ) : (
          <button key={d.id} className="tx-row" onClick={() => go({ page: "invoice", id: d.id })}>
            <span>{d.number || "Draft"}</span>
            <span>
              <Initial name={d.party.name} />
              <b>{d.party.name}</b>
            </span>
            <span>{money(month ? netTotal(d) : d.total)}</span>
            <span>
              {d.kind === "sale" ? <FileText size={13} /> : <ReceiptText size={13} />}
              {d.kind === "sale" ? "Sale" : "Purchase"}
            </span>
            <span>{displayDate(d.dueDate)}</span>
            <span>
              <Badge doc={d} />
            </span>
            <span>{displayDate(d.date)}</span>
          </button>
        ),
      )}
    </>
  );
}

function ExpenseRow({ finding, go }: { finding: ExpenseFinding; go: ScreenProps["go"] }) {
  const { vouchers, amount, account, paidFrom, highAgainstMedian } = finding;
  const first = vouchers[0]!;
  const duplicate = vouchers.length > 1;
  const [expanded, setExpanded] = useState(false);
  return (
    <li className="expense-finding">
      <div>
        <strong>
          {money(amount)}
          {duplicate && " each"}
        </strong>
        <p>
          {displayDate(first.date)} · <bdi>{account}</bdi> · {paidFrom}
        </p>
      </div>
      <div>
        {duplicate && (
          <div>
            <span>Possible duplicate</span>
            <p>
              {vouchers.length} entries with the same{" "}
              {first.reference.trim() ? "reference" : "memo"} ·{" "}
              <bdi>{first.reference.trim() || first.memo}</bdi>
            </p>
          </div>
        )}
        {highAgainstMedian !== undefined && (
          <div>
            <span>Unusually high amount</span>
            <p>
              At least 3× this account’s median · {money(highAgainstMedian)} across 5 prior expenses
            </p>
          </div>
        )}
        {!duplicate && (
          <p>
            <bdi>{first.memo}</bdi>
            {first.reference && (
              <>
                {" "}
                · Ref. <bdi>{first.reference}</bdi>
              </>
            )}
          </p>
        )}
      </div>
      {duplicate ? (
        <InlineButton aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Hide vouchers" : "Compare vouchers"} <ChevronDown size={14} />
        </InlineButton>
      ) : (
        <InlineButton onClick={() => go({ page: "vouchers", id: first.id })}>
          Open voucher <ChevronRight size={14} />
        </InlineButton>
      )}
      {duplicate && expanded && (
        <div className="expense-matches">
          <PagedRegister rows={vouchers} label="Matching expense vouchers">
            {(visible) =>
              visible.map((v) => (
                <button
                  className="expense-match"
                  key={v.id}
                  onClick={() => go({ page: "vouchers", id: v.id })}
                >
                  <bdi>{v.memo}</bdi>
                  <small>
                    {v.reference && (
                      <>
                        Ref. <bdi>{v.reference}</bdi> ·{" "}
                      </>
                    )}
                    #{v.id.slice(0, 8)}
                  </small>
                  <ChevronRight size={14} />
                </button>
              ))
            }
          </PagedRegister>
        </div>
      )}
    </li>
  );
}

const expenseFilters = ["All", "Possible duplicates", "High amounts"] as const;

function ExpenseReview({ vouchers, go }: { vouchers: Voucher[]; go: ScreenProps["go"] }) {
  const { checked, groups } = useMemo(() => {
    const { checked, findings } = reviewExpenses(vouchers);
    return {
      checked,
      groups: {
        All: findings,
        "Possible duplicates": findings.filter((f) => f.vouchers.length > 1),
        "High amounts": findings.filter((f) => f.highAgainstMedian !== undefined),
      },
    };
  }, [vouchers]);
  const [filter, setFilter] = useState<(typeof expenseFilters)[number]>("All");
  const [showChecks, setShowChecks] = useState(false);
  const [all, setAll] = useState(false);
  const preview = 3;
  const count = groups.All.length;
  const showFilters =
    count > preview &&
    groups["Possible duplicates"].length > 0 &&
    groups["High amounts"].length > 0;
  const selected = showFilters ? filter : "All";
  const rows = groups[selected];
  const summary = count
    ? `${count.toLocaleString("en-IN")} suggestion${count === 1 ? "" : "s"}`
    : "No flags";
  if (!checked) return null;
  return (
    <section
      data-clear={(!count && !showChecks) || undefined}
      className="surface expense-review"
      aria-label="Expense review"
    >
      <header>
        <div>
          <h2>Expense review</h2>
          <p>
            {checked.toLocaleString("en-IN")} checked · {summary}
          </p>
        </div>
        {count > preview && (
          <div className="filters">
            {showFilters && (
              <div role="group" aria-label="Expense review filter">
                {expenseFilters.map((name) => (
                  <button
                    key={name}
                    aria-pressed={selected === name}
                    onClick={() => {
                      setFilter(name);
                      setAll(false);
                    }}
                  >
                    {name} · {groups[name].length.toLocaleString("en-IN")}
                  </button>
                ))}
              </div>
            )}
            {rows.length > preview && (
              <button aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? "Show less" : "View all"}
              </button>
            )}
          </div>
        )}
      </header>
      <PagedRegister
        key={selected}
        label="Expense review pages"
        rows={all ? rows : rows.slice(0, preview)}
      >
        {(visible) => (
          <ul>
            {visible.map((finding) => (
              <ExpenseRow key={finding.vouchers[0]!.id} finding={finding} go={go} />
            ))}
          </ul>
        )}
      </PagedRegister>
      <button
        className="expense-info"
        aria-expanded={showChecks}
        onClick={() => setShowChecks(!showChecks)}
      >
        How expenses are checked
      </button>
      {showChecks && (
        <PortalStep guide title="How expenses are checked" close={() => setShowChecks(false)}>
          <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
            <p>
              Raven checks all dates locally and skips reversed vouchers. Possible duplicates share
              a date, amount, expense account, payment account and reference. If both references are
              blank, the memos must match. Case and extra spaces are ignored.
            </p>
            <p>
              A high amount is at least 3× the median of the last five expenses on the same expense
              account from earlier dates. This check needs all five. Matches can be legitimate.
              Reviewing them leaves your books unchanged.
            </p>
          </div>
        </PortalStep>
      )}
    </section>
  );
}

function Funds({ books, go }: Pick<ScreenProps, "books" | "go">) {
  const { receipts, payments, advanceReceipts, advancePayments, advances } = cashData(books);
  const customer = advances.sale;
  const supplier = advances.purchase;
  return (
    <div className="dash-funds">
      <section className="surface">
        <h2>Cash and bank movement</h2>
        <dl className="dash-cash">
          <div>
            <dt>Receipts</dt>
            <dd>{formatPaise(receipts)}</dd>
            {advanceReceipts > 0n && (
              <dd className="dash-funds-note">
                Includes {formatPaise(advanceReceipts)} in advance funding and refunds
              </dd>
            )}
          </div>
          <div>
            <dt>Payments</dt>
            <dd>{formatPaise(payments)}</dd>
            {advancePayments > 0n && (
              <dd className="dash-funds-note">
                Includes {formatPaise(advancePayments)} in advance funding and refunds
              </dd>
            )}
          </div>
          <div>
            <dt>Net movement</dt>
            <dd
              style={{
                color:
                  receipts === payments ? undefined : receipts > payments ? "#59d79a" : "#ff9466",
              }}
            >
              {formatPaise(receipts - payments)}
            </dd>
          </div>
        </dl>
      </section>
      {(customer.recorded > 0n || supplier.recorded > 0n) && (
        <section className="surface">
          <header>
            <h2>Advances available</h2>
            <InlineButton onClick={() => go({ page: "advances" })}>
              Open register <ArrowUpRight size={14} />
            </InlineButton>
          </header>
          <dl>
            <div>
              <dt>Customer advances</dt>
              <dd>{formatPaise(customer.available)}</dd>
              {customer.applied > 0n && (
                <dd className="dash-funds-note">
                  {formatPaise(customer.applied)} applied to invoices
                </dd>
              )}
            </div>
            <div>
              <dt>Supplier advances</dt>
              <dd>{formatPaise(supplier.available)}</dd>
              {supplier.applied > 0n && (
                <dd className="dash-funds-note">
                  {formatPaise(supplier.applied)} applied to bills
                </dd>
              )}
            </div>
          </dl>
        </section>
      )}
    </div>
  );
}

export function Overview(p: ScreenProps) {
  const { books, go } = p,
    [month, setMonth] = useState("");
  const posted = books.invoices.filter((d) => d.status === "issued"),
    sales = posted.filter((d) => d.kind === "sale"),
    bills = posted.filter((d) => d.kind === "purchase");
  const now = today();
  const sold = invoiceSummary(sales, now);
  const purchased = invoiceSummary(bills, now);
  const cards = [
    {
      name: "Sales incl. GST",
      icon: FileText,
      docs: sales,
      summary: sold,
      color: "#ef5926",
      page: "sales" as const,
    },
    {
      name: "Purchases incl. GST",
      icon: ReceiptText,
      docs: bills,
      summary: purchased,
      color: "#6599ff",
      page: "purchases" as const,
    },
    {
      name: "To collect",
      icon: ArrowDownLeft,
      docs: sales,
      summary: sold,
      color: "#3ed594",
      page: "sales" as const,
    },
    {
      name: "To pay",
      icon: Wallet,
      docs: bills,
      summary: purchased,
      color: "#f2c658",
      page: "purchases" as const,
    },
  ];
  return (
    <div className="dashboard">
      <div className="dash-header">
        <div>
          <h1>Overview</h1>
          <p>All-time balances in INR, net of returns · {displayDate(now)}</p>
        </div>
        {p.member?.role !== "viewer" && (
          <div>
            <button onClick={() => go({ page: "compose", kind: "purchase" })}>
              <ReceiptText />
              Add bill
            </button>
            <button
              className="primary-action"
              onClick={() => go({ page: "compose", kind: "sale" })}
            >
              <Plus />
              New invoice
            </button>
          </div>
        )}
      </div>
      <div className="metrics">
        {cards.map(({ name, icon: Icon, summary, docs, color, page }, i) => {
          const { net, paid, open, overdue: late } = summary;
          const amount = i < 2 ? net : open;
          const percent = Math.round((100 * (i < 2 ? paid : late)) / (amount || 1));
          return (
            <button
              key={name}
              className="surface metric"
              onClick={() => go(i < 2 ? { page } : { page, filter: "Open" })}
            >
              <div>
                <span className="rv-icon" style={{ color }}>
                  <Icon size={15} />
                </span>
                {name}
                <ArrowUpRight size={14} />
              </div>
              <strong>{money(amount)}</strong>
              <div className="segments">
                <i style={{ width: percent + "%", background: color }} />
              </div>
              <small>
                {amount ? (
                  <>
                    <b style={{ color: i < 2 ? "#59d79a" : late ? "#ff9466" : "#59d79a" }}>
                      {percent}%
                    </b>{" "}
                    {i < 2 ? "settled" : "overdue"}
                  </>
                ) : i < 2 ? (
                  docs.length ? (
                    "Fully adjusted by notes"
                  ) : (
                    "No issued documents"
                  )
                ) : (
                  "Nothing outstanding"
                )}
              </small>
            </button>
          );
        })}
      </div>
      <Funds books={books} go={go} />
      <div className="dash-charts">
        <SalesChart
          docs={sales}
          select={(m) => {
            setMonth(m);
            if (m) document.getElementById("recent-docs")?.scrollIntoView({ block: "nearest" });
          }}
        />
        <Receivables docs={sales} p={p} />
      </div>
      <ExpenseReview key={books.company.id} vouchers={books.vouchers} go={go} />
      <Recent key={books.company.id} p={p} month={month} clear={() => setMonth("")} />
    </div>
  );
}
