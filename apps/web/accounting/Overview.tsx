import { useState } from "react";
import { ChevronRight, Palette, Plus, ReceiptText, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { availableAdvance } from "./advances";
import { displayDate, money, type Books, type Invoice, type ScreenProps } from "./books";
import { Amount, Badge, heading, Initial, panel, status, UnfinishedDocuments } from "./Common";
import { billingDrafts } from "./draftStore";
import { netTotal, outstanding, sumOpen } from "./financialStatements";

export function invoiceMatches(d: Invoice, q: string) {
  return [
    d.number,
    d.reference,
    d.party.name,
    d.party.taxId,
    d.total / 100,
    money(d.total),
    ...(d.credited ? [netTotal(d) / 100, money(netTotal(d))] : []),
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
        <span className="text-right">Net total</span>
      </div>
      {rows.map((d) => (
        <button
          className={
            cols +
            " group w-full border-b border-border py-3.5 text-left text-[13px] last:border-0 hover:bg-quiet"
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
            <Amount value={d.status === "issued" ? netTotal(d) : d.total} />
            {d.status === "issued" && !!d.credited && (
              <span className="text-xs text-muted-foreground">
                {d.kind === "sale" ? "Credit" : "Debit"} notes · {money(d.credited)}
              </span>
            )}
            {d.status === "issued" && outstanding(d) > 0 && !!(d.paid || d.credited) && (
              <span className="text-xs text-muted-foreground">{money(outstanding(d))} due</span>
            )}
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
  const canEditDraft = p.member?.role !== "viewer";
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
        {canEditDraft && (
          <div className="flex flex-wrap gap-2">
            {!sale && (
              <Button variant="outline" size="lg" onClick={() => p.go({ page: "capture" })}>
                Capture bill from file
              </Button>
            )}
            {sale && !p.member && (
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
        )}
      </header>
      {canEditDraft && (
        <UnfinishedDocuments
          entries={billingDrafts.unfinished(p.books.company.id, kind)}
          go={p.go}
        />
      )}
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
          {["All", "Open", "Overdue", "Paid", "Settled", "Draft", "Void"].map((k) => (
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
              : !canEditDraft
                ? sale
                  ? "No sales invoices"
                  : "No purchase bills"
                : sale
                  ? "Send your first invoice"
                  : "Record a purchase"}
          </h2>
          {(all.length > 0 || canEditDraft) && (
            <p className="mb-1 text-[13px] text-muted-foreground">
              {all.length
                ? "Try a different name or status."
                : "Save a draft and review it before it changes the ledger."}
            </p>
          )}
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
          ) : canEditDraft ? (
            <Button onClick={create}>
              <Plus />
              {sale ? "Create invoice" : "Add bill"}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}

// Sum the cash and bank sides of each event together. Transfers net to zero.
export function cashData(books: Books) {
  const sales = new Set(books.invoices.filter((x) => x.kind === "sale").map((x) => x.id));
  let receipts = 0n,
    payments = 0n;
  for (const p of books.payments) {
    if (p.reversed) continue;
    if (sales.has(p.invoiceId)) receipts += BigInt(p.amount);
    else payments += BigInt(p.amount);
  }
  for (const v of books.vouchers) {
    if (v.reversed || v.kind === "opening") continue;
    const net = v.lines.reduce(
      (sum, line) =>
        line.account === "Cash" || line.account === "Bank"
          ? sum + BigInt(line.debit) - BigInt(line.credit)
          : sum,
      0n,
    );
    if (net > 0n) receipts += net;
    else payments -= net;
  }
  const advances = {
    sale: { recorded: 0n, refunded: 0n, applied: 0n, available: 0n },
    purchase: { recorded: 0n, refunded: 0n, applied: 0n, available: 0n },
  };
  for (const advance of books.advances ?? []) {
    if (advance.reversed) continue;
    const totals = advances[advance.kind];
    totals.recorded += BigInt(advance.amount);
    totals.available += BigInt(availableAdvance(advance));
    for (const event of advance.events) {
      if (event.reversed) continue;
      if (event.type === "refund") totals.refunded += BigInt(event.amount);
      else totals.applied += BigInt(event.amount);
    }
  }
  const advanceReceipts = advances.sale.recorded + advances.purchase.refunded;
  const advancePayments = advances.purchase.recorded + advances.sale.refunded;
  return {
    receipts: receipts + advanceReceipts,
    payments: payments + advancePayments,
    advanceReceipts,
    advancePayments,
    advances,
  };
}
