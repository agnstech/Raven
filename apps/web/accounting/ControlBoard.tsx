import { useId, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  FileCheck2,
  Landmark,
  PackageOpen,
  ReceiptText,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { displayDate, type ScreenProps } from "./books";
import { formatPaise } from "./financialStatements";
import { cashTimeline, type Projection } from "./cashTimeline";
import type { Queue } from "./controlQueue";

const axis = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const short = (day: string) => displayDate(day).slice(0, 6);

function CashChart({ books, forecast }: { books: ScreenProps["books"]; forecast: Projection }) {
  const { posted, projected } = useMemo(
    () => cashTimeline(books.postings, forecast),
    [books.postings, forecast],
  );
  const [days, period] = useState(30);
  const [index, inspect] = useState<number>();
  const id = useId();
  const points = [...posted.slice(-days), ...projected.slice(0, days)];
  const now = days - 1;
  const selected = index ?? now;
  const point = points[selected]!;
  const amounts = points.map((p) => p.balance);
  const low = amounts.reduce((a, b) => (a < b ? a : b)),
    high = amounts.reduce((a, b) => (a > b ? a : b));
  // Leave room for distinct compact axis labels on flat or near-flat balances.
  const padding = [
    100n,
    (high - low) / 8n,
    (high < 0n ? -low : high) / 5n - (high - low) / 2n,
  ].reduce((a, b) => (a > b ? a : b));
  const bottom = low - padding,
    range = high - low + 2n * padding;
  const x = (i: number) => (100 * i) / (points.length - 1);
  const y = (v: bigint) => 100 - (100 * Number(v - bottom)) / Number(range);
  const coords = points.map((p, i) => x(i) + "," + y(p.balance));
  const postedLine = coords.slice(0, days).join(" ");
  const readout =
    (selected > now ? "Projected" : "Posted") +
    " · " +
    displayDate(point.day) +
    " · " +
    formatPaise(point.balance);
  return (
    <section className="cc-chart">
      <header className="ac-row">
        <h2>Cash outlook</h2>
        <div className="cc-toggle" role="group" aria-label="Days either side of today">
          {[7, 14, 30].map((n) => (
            <button
              key={n}
              aria-pressed={days === n}
              onClick={() => {
                period(n);
                inspect(undefined);
              }}
            >
              {n}D
            </button>
          ))}
        </div>
      </header>
      <div className="cc-legend">
        {index === undefined ? (
          <>
            <span>Posted</span>
            <span>Projected</span>
          </>
        ) : (
          readout
        )}
      </div>
      <div className="cc-plot">
        {[0, 1, 2, 3, 4].map((n) => {
          const amount = bottom + (range * BigInt(4 - n)) / 4n;
          return (
            <div className="cc-gridline" key={n} style={{ top: n * 25 + "%" }}>
              <span>₹{axis.format(Number(amount) / 100)}</span>
            </div>
          );
        })}
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#ff8254" stopOpacity=".25" />
              <stop offset="1" stopColor="#ff8254" stopOpacity=".01" />
            </linearGradient>
          </defs>
          <polygon
            fill={"url(#" + id + ")"}
            points={"0,100 " + postedLine + " " + x(now) + ",100"}
          />
          <polyline points={postedLine} stroke="#ff8457" />
          <polyline points={coords.slice(now).join(" ")} stroke="#83baff" strokeDasharray="5 5" />
        </svg>
        {[0, Math.floor(now / 2), now, now + Math.ceil(days / 2), points.length - 1].map((i) => (
          <span key={i} className="cc-tick" style={{ left: x(i) + "%" }}>
            {i === now ? "Today" : short(points[i]!.day)}
          </span>
        ))}
        <div className="cc-marker" style={{ left: x(selected) + "%" }}>
          <i
            style={{
              top: y(point.balance) + "%",
              background: selected > now ? "#83baff" : "#ff8457",
            }}
          />
        </div>
        <input
          type="range"
          aria-label="Explore daily cash balance"
          aria-valuetext={readout}
          min={0}
          max={points.length - 1}
          value={selected}
          onFocus={() => inspect(selected)}
          onChange={(e) => inspect(e.currentTarget.valueAsNumber)}
          onBlur={() => inspect(undefined)}
          onPointerLeave={(e) => {
            if (!e.currentTarget.matches(":focus-visible")) inspect(undefined);
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            inspect(
              Math.max(
                0,
                Math.min(
                  points.length - 1,
                  Math.round(((e.clientX - rect.left) / rect.width) * (points.length - 1)),
                ),
              ),
            );
          }}
        />
      </div>
      <small>
        Assumes on-time settlement. Excludes overdue invoices and bills, opening dues and new
        activity.
      </small>
    </section>
  );
}

const priorities: [string, string, LucideIcon, string][] = [
  ["Approvals", "Review approvals", ClipboardCheck, "violet"],
  ["E-way validity", "Check expiring bills", Truck, "orange"],
  ["Collections", "Collect amounts due", CalendarClock, "green"],
  ["Supplier payments", "Plan payments", ReceiptText, "orange"],
  ["Unbilled goods", "Bill deliveries & receipts", PackageOpen, "blue"],
  ["GST exceptions", "Resolve GST issues", FileCheck2, "violet"],
  ["Unmatched bank", "Match bank entries", Landmark, "blue"],
  ["Stock alerts", "Check stock", PackageOpen, "orange"],
  ["Similar bills", "Check similar bills", ReceiptText, "orange"],
  ["Expense alerts", "Check expenses", ChartNoAxesCombined, "violet"],
  ["Unused advances", "Allocate advances", Wallet, "green"],
  ["Recurring sales", "Review recurring sales", CalendarClock, "blue"],
  ["Saved drafts", "Finish drafts", FileCheck2, "violet"],
];

export function ControlBoard({
  books,
  forecast,
  groups,
  pending,
  show,
  go,
}: Pick<ScreenProps, "books" | "go"> & {
  forecast: Projection;
  groups: Queue[];
  pending: number;
  show: (label: string) => void;
}) {
  const counts = new Map(groups.map((g) => [g.label, g.rows.length]));
  counts.set("Approvals", pending);
  const active = priorities.filter(([key]) => counts.get(key)).slice(0, 5);
  const metrics: [string, bigint, string, LucideIcon, string, () => void][] = [
    [
      "Cash & bank",
      forecast.opening,
      "Current balance",
      Wallet,
      "violet",
      () => go({ page: "ledger" }),
    ],
    [
      "Expected receipts",
      forecast.receipts,
      "Next 30 days",
      ArrowDownLeft,
      "green",
      () => show("Expected receipts"),
    ],
    [
      "Expected payments",
      forecast.payments,
      "Next 30 days",
      ArrowUpRight,
      "orange",
      () => show("Expected payments"),
    ],
    [
      "Projected balance",
      forecast.closing,
      "By " + displayDate(forecast.end),
      ChartNoAxesCombined,
      "blue",
      () => show("30-day forecast"),
    ],
  ];
  return (
    <>
      <div className="cc-metrics">
        {metrics.map(([label, value, hint, Icon, tone, open]) => (
          <button key={label} onClick={open}>
            <span>
              <i data-tone={tone}>
                <Icon size={15} />
              </i>
              {label}
            </span>
            <strong className={value < 0n ? "text-loss" : ""}>{formatPaise(value)}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </div>
      <div className="cc-overview">
        <CashChart books={books} forecast={forecast} />
        <section className="cc-attention">
          <header className="ac-row">
            <h2>Needs attention</h2>
            <button className="ac-link" onClick={() => show("")}>
              View all <ArrowUpRight size={14} />
            </button>
          </header>
          {active.length ? (
            active.map(([key, label, Icon, tone]) => (
              <button className="cc-priority" key={key} onClick={() => show(key)}>
                <i data-tone={tone}>
                  <Icon size={15} />
                </i>
                {label}
                <b>{counts.get(key)!.toLocaleString("en-IN")}</b>
                <ChevronRight size={14} />
              </button>
            ))
          ) : (
            <div className="cc-empty">
              <ClipboardCheck size={22} />
              No urgent items
            </div>
          )}
        </section>
      </div>
    </>
  );
}
