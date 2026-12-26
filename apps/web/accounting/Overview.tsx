import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Landmark,
  Palette,
  Plus,
  ReceiptText,
  Search,
  UserRoundPlus,
  type LucideIcon,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { displayDate, money, today, type Books, type Invoice, type ScreenProps } from "./books";
import { Amount, Badge, heading, Initial, panel, status } from "./Common";
import { Hills } from "./Hills";

export const outstanding = (d: Invoice) => (d.status === "issued" ? d.total - d.paid : 0);
export const sumOpen = (rows: Invoice[]) => rows.reduce((s, d) => s + outstanding(d), 0);
export function invoiceMatches(d: Invoice, q: string) {
  return [
    d.number,
    d.reference,
    d.party.name,
    d.party.taxId,
    d.total / 100,
    money(d.total),
    ...d.items.map((i) => i.description),
  ]
    .join(" ")
    .toLowerCase()
    .includes(q.trim().toLowerCase());
}
function Table({ rows, go }: { rows: Invoice[]; go: ScreenProps["go"] }) {
  const cols =
    "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 @md:grid-cols-[minmax(0,1fr)_90px_112px] @2xl:grid-cols-[minmax(0,1fr)_100px_90px_120px_20px]";
  return (
    <div className="@container">
      <div
        className={cols + " border-b border-border py-3 text-xs font-medium text-muted-foreground"}
      >
        <span>Contact</span>
        <span className="hidden @2xl:block">Due date</span>
        <span className="hidden @md:block">Status</span>
        <span className="text-right">Total</span>
      </div>
      {rows.map((d) => (
        <button
          className={
            cols +
            " group w-full border-b border-[#edecf3] py-3.5 text-left text-[13px] last:border-0 hover:bg-quiet"
          }
          key={d.id}
          onClick={() => go({ page: "invoice", id: d.id })}
        >
          <div className="flex min-w-0 items-center gap-3">
            <Initial name={d.party.name} />
            <div className="min-w-0">
              <div className="truncate font-medium group-hover:text-primary">{d.party.name}</div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">
                {d.number || "Draft"} · {displayDate(d.date)}
              </div>
            </div>
          </div>
          <span className="hidden text-muted-foreground @2xl:block">{displayDate(d.dueDate)}</span>
          <span className="hidden @md:block">
            <Badge doc={d} />
          </span>
          <div className="grid justify-items-end gap-1 text-right">
            <Amount value={d.total} />
            <span className="@md:hidden">
              <Badge doc={d} />
            </span>
          </div>
          <ChevronRight size={16} className="hidden text-muted-foreground @2xl:block" />
        </button>
      ))}
    </div>
  );
}

export function DocumentList(p: ScreenProps) {
  const sale = p.route.page === "sales";
  const kind = sale ? "sale" : "purchase";
  const [search, setSearch] = useState("");
  const [filter, choose] = useState(
    "filter" in p.route && p.route.filter ? String(p.route.filter) : "All",
  );
  const [limit, more] = useState(40);
  const all = p.books.invoices
    .filter((d) => d.kind === kind)
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date));
  const rows = all.filter(
    (d) =>
      (filter === "All" || status(d) === filter || (filter === "Open" && outstanding(d) > 0)) &&
      (!search || invoiceMatches(d, search)),
  );
  const create = () => p.go({ page: "compose", kind });
  return (
    <section>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className={heading}>{sale ? "Sales invoices" : "Purchase bills"}</h1>
        <div className="flex flex-wrap gap-2">
          {sale && (
            <Button variant="outline" size="lg" onClick={() => p.go({ page: "template" })}>
              <Palette />
              Invoice design
            </Button>
          )}
          <Button size="lg" onClick={create}>
            <Plus />
            {sale ? "New invoice" : "New bill"}
          </Button>
        </div>
      </header>
      <div
        className={
          panel +
          " mb-6 grid divide-y divide-border px-5 py-4 @md:grid-cols-3 @md:divide-x @md:divide-y-0"
        }
      >
        {[
          ["Open", sale ? "To collect" : "To pay", sumOpen(all)],
          ["Overdue", "Overdue", sumOpen(all.filter((d) => status(d) === "Overdue"))],
          [
            "Draft",
            "Draft value",
            all.reduce((s, d) => s + (d.status === "draft" ? d.total : 0), 0),
          ],
        ].map(([key, label, value]) => (
          <button
            key={key}
            onClick={() => {
              choose(String(key));
              setSearch("");
            }}
            className="flex flex-wrap justify-between gap-1 py-2 text-left hover:text-primary @md:grid @md:py-0 @md:not-first:pl-5"
          >
            <span className="text-[13px] text-muted-foreground">{label}</span>
            <span className="text-base font-semibold tracking-tight @md:text-xl">
              {money(Number(value))}
            </span>
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          {["All", "Open", "Overdue", "Paid", "Draft", "Void"].map((k) => (
            <button
              className="rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground hover:bg-quiet aria-pressed:bg-secondary aria-pressed:text-secondary-foreground"
              key={k}
              aria-pressed={filter === k}
              onClick={() => choose(k)}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Search size={16} className="text-muted-foreground" />
          <Input
            nativeInput
            type="search"
            aria-label="Find documents"
            placeholder="Name, item or number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      {rows.length ? (
        <>
          <Table rows={rows.slice(0, limit)} go={p.go} />
          {rows.length > limit && (
            <Button variant="outline" onClick={() => more(limit + 40)}>
              Show more
            </Button>
          )}
        </>
      ) : (
        <div className={panel + " mt-6 grid place-items-center gap-3 px-6 py-14 text-center"}>
          <ReceiptText size={26} className="text-primary" />
          <h2 className="text-lg font-semibold">
            {all.length
              ? "No matching records"
              : sale
                ? "Send your first invoice"
                : "Record a purchase"}
          </h2>
          <p className="mb-1 text-[13px] text-muted-foreground">
            {all.length
              ? "Try a different name or status."
              : "Save a draft and review it before it changes the ledger."}
          </p>
          {all.length ? (
            <Button
              variant="outline"
              onClick={() => {
                choose("All");
                setSearch("");
              }}
            >
              Clear filters
            </Button>
          ) : (
            <Button onClick={create}>
              <Plus />
              {sale ? "Create invoice" : "Add bill"}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function Tasks(p: ScreenProps) {
  const items: [LucideIcon, string, string, boolean, () => void][] = [
    [
      UserRoundPlus,
      "Add a contact",
      "Customer, supplier or both",
      !!p.books.parties.length,
      () => p.editParty(),
    ],
    [
      Palette,
      "Design your invoice",
      "Logo, layout and UPI QR",
      !!(
        p.books.company.template.logo ||
        p.books.company.template.upiId ||
        p.books.company.template.layout !== "modern" ||
        p.books.company.template.accent !== "#5046d6"
      ),
      () => p.go({ page: "template" }),
    ],
    [
      FileText,
      "Create an invoice",
      "Save a draft or issue it",
      p.books.invoices.some((d) => d.kind === "sale"),
      () => p.go({ page: "compose", kind: "sale" }),
    ],
    [
      ReceiptText,
      "Record a bill",
      "Track what you owe",
      p.books.invoices.some((d) => d.kind === "purchase"),
      () => p.go({ page: "compose", kind: "purchase" }),
    ],
  ];
  return (
    <div className={panel + " overflow-hidden @3xl:grid @3xl:grid-cols-[.9fr_1.15fr]"}>
      <div className="relative min-h-[170px] overflow-hidden">
        <Hills />
      </div>
      <div className="px-5 py-5 @lg:px-7">
        <h2 className="mb-2 text-[18px] font-semibold tracking-[-.035em]">Set up your books</h2>
        {items.map(([Icon, title, subtitle, done, action]) => (
          <button
            key={title}
            className="group flex w-full items-center gap-3 border-b border-[#eff0f4] py-3 text-left last:border-0"
            onClick={action}
          >
            <span
              className={
                "grid size-9 shrink-0 place-items-center rounded-xl " +
                (done
                  ? "bg-emerald-50 text-gain"
                  : "bg-quiet text-muted-foreground group-hover:bg-secondary group-hover:text-primary")
              }
            >
              {done ? <Check size={18} /> : <Icon size={17} />}
            </span>
            <span className="flex-1">
              <span className="block font-medium group-hover:text-primary">{title}</span>
              <span className="text-xs text-muted-foreground">{subtitle}</span>
            </span>
            <ArrowUpRight size={16} className="text-muted-foreground" />
          </button>
        ))}
      </div>
    </div>
  );
}

export function cashData(books: Books) {
  const byId = new Map(books.invoices.map((d) => [d.id, d]));
  return books.payments
    .filter((x) => !x.reversed)
    .map((p) => ({ ...p, sale: byId.get(p.invoiceId)?.kind === "sale" }));
}

function CashChart(p: ScreenProps) {
  const [range, setRange] = useState(6);
  const d = new Date(today() + "T12:00:00");
  const payments = cashData(p.books);
  const monthly = Array.from({ length: range }, (_, i) => {
    const date = new Date(d.getFullYear(), d.getMonth() + 1 + i - range, 1);
    const prefix = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
    const records = payments.filter((payment) => payment.date.startsWith(prefix));
    return {
      name: date.toLocaleDateString("en-GB", { month: "short" }),
      prefix,
      received: records.reduce((sum, x) => sum + (x.sale ? x.amount : 0), 0),
      spent: records.reduce((sum, x) => sum + (x.sale ? 0 : x.amount), 0),
    };
  });
  const [hover, setHover] = useState("");
  const point = monthly.find((x) => x.prefix === hover);
  const max = Math.max(...monthly.flatMap((x) => [x.received, x.spent]), 1);
  const net = monthly.reduce((sum, x) => sum + x.received - x.spent, 0);
  return (
    <section className={panel + " p-5"}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight">Cash flow</h2>
        <label className="relative inline-flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium has-focus-visible:ring-2 has-focus-visible:ring-ring">
          <CalendarDays size={14} />
          Last {range} months
          <ChevronDown size={12} />
          <select
            className="absolute inset-0 size-full opacity-0"
            value={range}
            aria-label="Cash flow period"
            onChange={(e) => setRange(Number(e.target.value))}
          >
            {[3, 6, 12].map((n) => (
              <option key={n} value={n}>
                {n} months
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className="mt-2 text-[26px] font-semibold tracking-tight">{money(net)}</div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span>
          <i className="mr-1 inline-block size-2 rounded-xs bg-primary" />
          Received {point && money(point.received)}
        </span>
        <span>
          <i className="mr-1 inline-block size-2 rounded-xs bg-[#bfbafa]" />
          Paid {point && money(point.spent)}
        </span>
      </div>
      <div className="relative mt-5 flex h-40">
        {[0, 25, 50, 75, 100].map((y) => (
          <div
            key={y}
            className="absolute inset-x-0 border-t border-dashed border-border"
            style={{ top: y + "%" }}
          />
        ))}
        {monthly.map((m) => (
          <button
            key={m.prefix}
            onClick={() => p.go({ page: "payments", month: m.prefix })}
            onMouseEnter={() => setHover(m.prefix)}
            onFocus={() => setHover(m.prefix)}
            onBlur={() => setHover("")}
            onMouseLeave={() => setHover("")}
            className="relative flex flex-1 items-end justify-center gap-[3%] rounded-md hover:bg-quiet"
            aria-label={m.prefix + " received " + money(m.received) + " paid " + money(m.spent)}
          >
            <span
              className="w-[28%] max-w-8 rounded-t bg-primary"
              style={{ height: (m.received / max) * 100 + "%" }}
            />
            <span
              className="w-[28%] max-w-8 rounded-t bg-[#bfbafa]"
              style={{ height: (m.spent / max) * 100 + "%" }}
            />
            <span className="absolute top-full mt-2 text-[11px] text-muted-foreground">
              {range === 12 ? m.name[0] : m.name}
            </span>
          </button>
        ))}
        {!monthly.some((m) => m.received || m.spent) && (
          <p className="pointer-events-none absolute inset-0 grid place-items-center text-center text-[13px] text-muted-foreground">
            <span className="bg-white p-2">No payments in this period</span>
          </p>
        )}
      </div>
      <div className="h-6" />
    </section>
  );
}

export function Overview(p: ScreenProps) {
  const { books, go } = p;
  const issued = books.invoices.filter((d) => d.status === "issued");
  const cash = cashData(books);
  const recent = [...books.invoices].reverse().slice(0, 6);
  const due = issued
    .filter((d) => outstanding(d) > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const cards: [LucideIcon, string, number, string, string, () => void][] = [
    [
      Landmark,
      "Net payments",
      cash.reduce((s, x) => s + (x.sale ? x.amount : -x.amount), 0),
      "All recorded receipts less payments",
      "bg-secondary text-primary",
      () => go({ page: "payments" }),
    ],
    [
      ArrowDownLeft,
      "To collect",
      sumOpen(due.filter((d) => d.kind === "sale")),
      "From customers",
      "bg-[#e2f6ee] text-gain",
      () => go({ page: "sales", filter: "Open" }),
    ],
    [
      ArrowUpRight,
      "To pay",
      sumOpen(due.filter((d) => d.kind === "purchase")),
      "To suppliers",
      "bg-[#fff0dc] text-[#af6018]",
      () => go({ page: "purchases", filter: "Open" }),
    ],
  ];
  return (
    <div className="grid gap-5">
      <header className="mb-1 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className={heading}>Overview</h1>
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            {displayDate(today())} · All balances in INR
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="lg"
            onClick={() => go({ page: "compose", kind: "purchase" })}
          >
            <ReceiptText />
            Add bill
          </Button>
          <Button size="lg" onClick={() => go({ page: "compose", kind: "sale" })}>
            <Plus />
            New invoice
          </Button>
        </div>
      </header>
      <div className="grid gap-3 @2xl:grid-cols-3 @4xl:gap-5">
        {cards.map(([Icon, name, value, caption, color, action]) => (
          <button
            key={name}
            className={
              panel +
              " group flex min-w-0 flex-wrap items-center justify-between gap-2 p-4 text-left hover:border-[#c5befc] @2xl:block @4xl:p-5"
            }
            onClick={action}
          >
            <span className="flex items-center gap-2.5 text-[13px] font-medium text-[#53586c]">
              <span className={"grid size-8 place-items-center rounded-[10px] " + color}>
                <Icon size={17} />
              </span>
              {name}
              <ChevronRight
                className="ml-auto hidden text-muted-foreground opacity-50 group-hover:opacity-100 @2xl:block"
                size={15}
              />
            </span>
            <span className="block text-xl font-semibold tracking-[-.04em] tabular-nums [overflow-wrap:anywhere] @2xl:mt-3 @4xl:text-[26px]">
              {money(value)}
            </span>
            <span className="mt-1 hidden text-xs text-muted-foreground @2xl:block">{caption}</span>
          </button>
        ))}
      </div>
      {!issued.length ? (
        <Tasks {...p} />
      ) : (
        <div className="grid gap-5 @3xl:grid-cols-[1.5fr_1fr]">
          <CashChart {...p} />
          <section className={panel + " p-5"}>
            <h2 className="mb-3 text-base font-semibold tracking-tight">Upcoming & overdue</h2>
            {due.slice(0, 4).map((d) => (
              <button
                className="flex w-full items-center gap-3 border-b border-border py-3 text-left text-[13px] last:border-0 hover:text-primary"
                key={d.id}
                onClick={() => go({ page: "invoice", id: d.id })}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{d.party.name}</span>
                  <span
                    className={
                      "mt-0.5 block text-xs " +
                      (d.dueDate < today() ? "text-red-700" : "text-muted-foreground")
                    }
                  >
                    {d.kind === "sale" ? "Collect" : "Pay"} · {displayDate(d.dueDate)}
                  </span>
                </span>
                <Amount value={outstanding(d)} />
              </button>
            ))}
            {!due.length && (
              <div className="grid h-56 place-items-center text-center text-muted-foreground">
                <div>
                  <Check className="mx-auto mb-2 text-gain" />
                  All invoices and bills are settled.
                </div>
              </div>
            )}
          </section>
        </div>
      )}
      <section className={panel + " px-5 py-4"}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold tracking-tight">Recent documents</h2>
          <button
            className="flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            onClick={() => go({ page: "ledger" })}
          >
            Open ledger <ArrowRight size={14} />
          </button>
        </div>
        {recent.length ? (
          <Table rows={recent} go={go} />
        ) : (
          <p className="mt-3 border-t border-border pt-4 pb-1 text-[13px] text-muted-foreground">
            Your saved invoices and purchase bills will appear here.
          </p>
        )}
      </section>
    </div>
  );
}
