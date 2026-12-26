import { useState } from "react";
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
  UserRoundPlus,
  Palette,
  ScrollText,
} from "lucide-react";
import { today, displayDate, money, type ScreenProps, type Invoice } from "./books";
import { outstanding, sumOpen } from "./Overview";
import { Badge, Initial, status } from "./Common";
import "./dashboard.css";

const months = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
const fy = (day: string) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
const sum = (docs: Invoice[]) => docs.reduce((n, d) => n + d.total, 0);
const short = (value: number) =>
  value === 0
    ? "₹0"
    : value >= 10000000
      ? "₹" + Number((value / 10000000).toFixed(2)) + "L"
      : value >= 100000
        ? "₹" + Number((value / 100000).toFixed(1)) + "k"
        : money(value);
const colors = ["#dc4818", "#ed76aa", "#70a5ff"];
function SalesChart({ docs, select }: { docs: Invoice[]; select: (month: string) => void }) {
  const now = today(),
    current = fy(now);
  const [year, choose] = useState(current);
  const [hover, focus] = useState("");
  const years = Array.from(new Set([current, current - 1, ...docs.map((d) => fy(d.date))])).sort(
    (a, b) => b - a,
  );
  const rows = months.map((name, i) => {
    const month = year + (i >= 9 ? 1 : 0) + "-" + String(((i + 3) % 12) + 1).padStart(2, "0");
    const items = docs.filter((d) => d.date.startsWith(month));
    const unpaid = sumOpen(items),
      late = sumOpen(items.filter((d) => d.dueDate < now));
    return { name, month, amount: sum(items), values: [sum(items) - unpaid, unpaid - late, late] };
  });
  const peak = Math.max(0, ...rows.map((r) => r.amount));
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, peak / 4)));
  const step = Math.max(1, Math.ceil(peak / 4 / unit) * unit);
  const point = rows.find((r) => r.month === hover);
  return (
    <section className="surface plot-card">
      <header>
        <div>
          <h2>Monthly sales</h2>
          <div className="legend">
            {["Collected", "Not yet overdue", "Overdue"].map((label, i) => (
              <span key={label}>
                <i style={{ background: colors[i] }} />
                {label}
              </span>
            ))}
          </div>
        </div>
        <label className="year">
          <CalendarDays size={14} />
          FY {year}–{String(year + 1).slice(-2)} <ChevronDown size={13} />
          <select
            aria-label="Sales financial year"
            value={year}
            onChange={(e) => {
              choose(Number(e.target.value));
              select("");
            }}
          >
            {years.map((y) => (
              <option value={y} key={y}>
                FY {y}–{String(y + 1).slice(-2)}
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className="plot">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="grid-line" style={{ bottom: i * 25 + "%" }}>
            <span>{peak || !i ? short(step * i) : ""}</span>
          </div>
        ))}
        {rows.map((r) => (
          <button
            key={r.month}
            className="month"
            aria-label={r.name + " sales " + money(r.amount)}
            onFocus={() => focus(r.month)}
            onMouseEnter={() => focus(r.month)}
            onMouseLeave={() => focus("")}
            onBlur={() => focus("")}
            onClick={() => select(r.month)}
          >
            <div className="column">
              {r.values.map(
                (v, i) =>
                  v > 0 && (
                    <i
                      key={colors[i]}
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
            No sales in this financial year
          </div>
        )}
        {point && !!peak && (
          <div className="plot-info">
            <b>
              {point.name} · {money(point.amount)}
            </b>
            <span>Collected {money(point.values[0]!)}</span>
            <span>Not yet overdue {money(point.values[1]!)}</span>
            <span>Overdue {money(point.values[2]!)}</span>
          </div>
        )}
      </div>
    </section>
  );
}
function Receivables({ p, docs }: { p: ScreenProps; docs: Invoice[] }) {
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
  if (!p.books.invoices.length && !p.books.vouchers.length && !p.books.stockItems.length)
    return (
      <section className="surface balances">
        <h2>Get started</h2>
        <p>Add your first records to see balances here.</p>
        <div className="setup-row">
          <button onClick={() => p.editParty()}>
            {p.books.parties.length ? <Check /> : <UserRoundPlus />}Add a contact
            <ArrowUpRight />
          </button>
          <button onClick={() => p.go({ page: "template" })}>
            <Palette />
            Design your invoice
            <ArrowUpRight />
          </button>
          <button onClick={() => p.go({ page: "compose", kind: "sale" })}>
            <FileText />
            Create an invoice
            <ArrowUpRight />
          </button>
        </div>
      </section>
    );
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
function Recent({ p, month, clear }: { p: ScreenProps; month: string; clear: () => void }) {
  const [filter, choose] = useState("All"),
    [all, show] = useState(false);
  const order = new Map(p.books.audit.map((e) => [e.target, e.revision]));
  const rows = [...p.books.invoices, ...p.books.vouchers]
    .reverse()
    .filter((d) =>
      "lines" in d
        ? !month && (filter === "All" || filter === "Vouchers")
        : month
          ? d.kind === "sale" && d.status === "issued" && d.date.startsWith(month)
          : filter === "All" ||
            (filter === "Sales" && d.kind === "sale") ||
            (filter === "Purchases" && d.kind === "purchase") ||
            (filter === "Overdue" && status(d) === "Overdue"),
    )
    .sort(
      (a, b) => b.date.localeCompare(a.date) || (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0),
    );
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
          <p>{month ? "Issued invoices in this month" : "Invoices, bills and vouchers"}</p>
        </div>
        <div className="filters">
          {month ? (
            <button onClick={clear}>Clear month</button>
          ) : (
            <div>
              {["All", "Sales", "Purchases", "Vouchers", "Overdue"].map((k) => (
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
          {rows.length > 7 && (
            <button onClick={() => show(!all)}>{all ? "Show less" : "View all"}</button>
          )}
        </div>
      </header>
      <div className="tx-row tx-head">
        {["Document", "Contact or memo", "Amount", "Type", "Due date", "Status", "Date"].map(
          (k) => (
            <span key={k}>{k}</span>
          ),
        )}
      </div>
      {rows.slice(0, all ? undefined : 7).map((d) =>
        "lines" in d ? (
          <button
            key={d.id}
            className="tx-row"
            onClick={() => p.go({ page: "vouchers", id: d.id })}
          >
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
          <button key={d.id} className="tx-row" onClick={() => p.go({ page: "invoice", id: d.id })}>
            <span>{d.number || "Draft"}</span>
            <span>
              <Initial name={d.party.name} />
              <b>{d.party.name}</b>
            </span>
            <span>{money(d.total)}</span>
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
      {!rows.length && (
        <p className="empty-list">
          {p.books.invoices.length || p.books.vouchers.length
            ? "No matching transactions."
            : "Your invoices, bills and vouchers will appear here."}
        </p>
      )}
    </section>
  );
}
export function Overview(p: ScreenProps) {
  const { books, go } = p,
    [month, setMonth] = useState("");
  const posted = books.invoices.filter((d) => d.status === "issued"),
    sales = posted.filter((d) => d.kind === "sale"),
    bills = posted.filter((d) => d.kind === "purchase");
  const cards = [
    {
      name: "Total sales",
      icon: FileText,
      docs: sales,
      amount: sum(sales),
      color: "#ef5926",
      page: "sales" as const,
    },
    {
      name: "Total purchases",
      icon: ReceiptText,
      docs: bills,
      amount: sum(bills),
      color: "#6599ff",
      page: "purchases" as const,
    },
    {
      name: "To collect",
      icon: ArrowDownLeft,
      docs: sales,
      amount: sumOpen(sales),
      color: "#3ed594",
      page: "sales" as const,
    },
    {
      name: "To pay",
      icon: Wallet,
      docs: bills,
      amount: sumOpen(bills),
      color: "#f2c658",
      page: "purchases" as const,
    },
  ];
  return (
    <div className="dashboard">
      <div className="dash-header">
        <div>
          <h1>Overview</h1>
          <p>All-time balances in INR · {displayDate(today())}</p>
        </div>
        <div>
          <button onClick={() => go({ page: "compose", kind: "purchase" })}>
            <ReceiptText />
            Add bill
          </button>
          <button className="white-action" onClick={() => go({ page: "compose", kind: "sale" })}>
            <Plus />
            New invoice
          </button>
        </div>
      </div>
      <div className="metrics">
        {cards.map(({ name, icon: Icon, amount, docs, color, page }, i) => {
          const open = sumOpen(docs),
            total = sum(docs),
            late = sumOpen(docs.filter((d) => d.dueDate < today()));
          const percent = Math.round(
            100 * (i < 2 ? (total - open) / (total || 1) : late / (open || 1)),
          );
          return (
            <button
              key={name}
              className="surface metric"
              onClick={() => go(i < 2 ? { page } : { page, filter: "Open" })}
            >
              <div>
                <Icon size={15} />
                {name}
                <ArrowUpRight size={14} />
              </div>
              <strong>{money(amount)}</strong>
              <div className="segments">
                <i style={{ width: percent + "%", background: color }} />
              </div>
              <small>
                {(i < 2 ? total : open) ? (
                  <>
                    <b style={{ color: i < 2 ? "#59d79a" : late ? "#ff9466" : "#59d79a" }}>
                      {percent}%
                    </b>{" "}
                    {i === 0 ? "collected" : i === 1 ? "paid" : "overdue"}
                  </>
                ) : i < 2 ? (
                  "No issued documents"
                ) : (
                  "Nothing outstanding"
                )}
              </small>
            </button>
          );
        })}
      </div>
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
      <Recent p={p} month={month} clear={() => setMonth("")} />
    </div>
  );
}
