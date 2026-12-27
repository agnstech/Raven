import { DateField } from "./DateField";
import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { PagedRegister } from "./PagedRegister";
import {
  ArrowUpRight,
  Download,
  History,
  Info,
  LockKeyhole,
  LockKeyholeOpen,
  Search,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Modal, labelClass, textBox } from "./Common";
import { displayDate, today, type AuditEvent, type Route, type ScreenProps } from "./books";
import { ControlSelect } from "./ControlSelect";
import "./accounts.css";
import "./audit.css";

const actions = new Map([
  ["createCompany", "Company created"],
  ["updateCompany", "Company updated"],
  ["saveTemplate", "Invoice design saved"],
  ["saveParty", "Contact saved"],
  ["importParties", "Contacts imported"],
  ["issueNote", "Return recorded"],
  ["reverseNote", "Return reversed"],
  ["saveQuotation", "Quotation saved"],
  ["setQuotationStatus", "Quotation status updated"],
  ["convertQuotation", "Quotation converted"],
  ["deleteQuotation", "Quotation deleted"],
  ["saveOrder", "Purchase order saved"],
  ["confirmOrder", "Purchase order confirmed"],
  ["cancelOrder", "Purchase order cancelled"],
  ["convertOrder", "Purchase order converted"],
  ["saveInvoice", "Document saved"],
  ["voidInvoice", "Document voided"],
  ["deleteDraft", "Draft deleted"],
  ["pay", "Payment recorded"],
  ["allocatePayment", "Payment allocated"],
  ["reversePayment", "Payment reversed"],
  ["recordPortal", "Portal reference recorded"],
  ["retirePortal", "Portal reference retired"],
  ["recordAdvance", "Advance recorded"],
  ["applyAdvance", "Advance applied"],
  ["refundAdvance", "Advance refunded"],
  ["reverseAdvance", "Advance entry reversed"],
  ["postVoucher", "Voucher posted"],
  ["createAccount", "Ledger created"],
  ["setAccountArchived", "Ledger status changed"],
  ["reverseVoucher", "Voucher reversed"],
  ["saveStockItem", "Stock item saved"],
  ["reconcileBank", "Bank entry reconciled"],
  ["unreconcileBank", "Bank reconciliation removed"],
  ["importOpenings", "Opening balances imported"],
  ["closeYear", "Financial year closed"],
  ["setPeriodLock", "Date lock changed"],
]);

function actionLabel(action: string) {
  return actions.get(action) ?? action;
}

type RecordLink = { route: Route; label: string };

function recordLinks(books: ScreenProps["books"]) {
  const notes = new Map(books.notes.map((n) => [n.id, n.number]));
  const quotations = new Map(books.quotations.map((q) => [q.id, q.number]));
  const orders = new Map(books.orders.map((order) => [order.id, order.number]));
  const invoices = new Map(books.invoices.map((item) => [item.id, item]));
  const payments = new Map<string, string>();
  const batches = new Map<string, RecordLink[]>();
  for (const payment of books.payments) {
    payments.set(payment.id, payment.invoiceId);
    if (!payment.batchId) continue;
    const invoice = invoices.get(payment.invoiceId);
    if (!invoice) continue;
    const links = batches.get(payment.batchId) ?? [];
    links.push({ route: { page: "invoice", id: invoice.id }, label: invoice.number });
    batches.set(payment.batchId, links);
  }
  const contacts = new Map(books.parties.map((item) => [item.id, item.name]));
  const portal = new Map((books.portalRecords ?? []).map((r) => [r.id, r.invoiceId]));
  const advances = new Map((books.advances ?? []).map((advance) => [advance.id, advance]));
  const stock = new Map(books.stockItems.map((item) => [item.id, item.name]));
  const vouchers = new Map(books.vouchers.map((item) => [item.id, item.reference || item.memo]));
  const accounts = new Map(books.customAccounts?.map((account) => [account.id, account.name]));
  function singleLink({ action, target: id }: AuditEvent): RecordLink | undefined {
    switch (action) {
      case "issueNote":
      case "reverseNote":
        return { route: { page: "notes", id }, label: notes.get(id) ?? "Return" };
      case "saveQuotation":
      case "setQuotationStatus":
      case "convertQuotation": {
        const number = quotations.get(id);
        return number ? { route: { page: "quotations", id }, label: number } : undefined;
      }
      case "saveOrder":
      case "confirmOrder":
      case "cancelOrder":
      case "convertOrder": {
        const number = orders.get(id);
        return number ? { route: { page: "orders", id }, label: number } : undefined;
      }
      case "recordPortal":
      case "retirePortal": {
        const invoiceId = portal.get(id);
        return invoiceId
          ? {
              route: { page: "portal", invoiceId },
              label: invoices.get(invoiceId)?.number || "Portal reference",
            }
          : undefined;
      }
      case "recordAdvance":
      case "applyAdvance":
      case "refundAdvance":
      case "reverseAdvance": {
        const advance = advances.get(id);
        const label =
          advance && [contacts.get(advance.partyId), advance.reference].filter(Boolean).join(" · ");
        return { route: { page: "advances", id }, label: label || "Advance" };
      }
      case "pay":
      case "reversePayment":
      case "saveInvoice":
      case "voidInvoice": {
        const payment = action === "pay" || action === "reversePayment";
        const invoice = invoices.get(payment ? (payments.get(id) ?? "") : id);
        if (invoice)
          return { route: { page: "invoice", id: invoice.id }, label: invoice.number || "Draft" };
        return payment ? { route: { page: "payments" }, label: "Payments" } : undefined;
      }
      case "saveParty": {
        const name = contacts.get(id);
        return name ? { route: { page: "party", id }, label: name } : undefined;
      }
      case "importParties":
        return { route: { page: "contacts" }, label: "Contacts" };
      case "postVoucher":
      case "reverseVoucher":
        return { route: { page: "vouchers", id }, label: vouchers.get(id) || "Voucher" };
      case "createAccount":
      case "setAccountArchived":
        return {
          route: { page: "ledger", chart: true },
          label: accounts.get(id) ?? "Chart of accounts",
        };
      case "saveStockItem":
        return { route: { page: "inventory", id }, label: stock.get(id) || "Stock item" };
      case "reconcileBank":
      case "unreconcileBank":
        return { route: { page: "banking" }, label: "Banking" };
      case "saveTemplate":
        return { route: { page: "template" }, label: "Invoice design" };
      case "createCompany":
      case "updateCompany":
        return { route: { page: "settings" }, label: "Company" };
    }
  }
  return (event: AuditEvent): RecordLink[] => {
    if (event.action === "allocatePayment")
      return batches.get(event.target) ?? [{ route: { page: "payments" }, label: "Payments" }];
    const link = singleLink(event);
    return link ? [link] : [];
  };
}

function csvCell(value: string) {
  const safe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function exportHistory(events: AuditEvent[], company: string) {
  const rows = [
    ["Company", "Revision", "Recorded (UTC)", "Action", "Target ID", "Details"],
    ...events.map((e) => [company, String(e.revision), e.created, e.action, e.target, e.detail]),
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "audit-history-" + today() + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function LockDialog({ p, unlock, close }: { p: ScreenProps; unlock: boolean; close: () => void }) {
  const current = p.books.company.lockedThrough || "";
  const [through, setThrough] = useState(unlock ? "" : current);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const reopening = unlock || (!!through && through < current);
  const title = unlock ? "Unlock all dates" : current ? "Change date lock" : "Set date lock";
  const valid =
    through !== current &&
    (unlock || (!!through && through <= today())) &&
    !!reason.trim() &&
    reason.length <= 300;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (p.busy || !valid || !event.currentTarget.reportValidity()) return;
    setError("");
    try {
      await p.save({ type: "setPeriodLock", through, reason: reason.trim() });
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the date lock. Try again.");
    }
  }

  return (
    <Modal title={title} close={close}>
      <form className="grid gap-4" onSubmit={submit}>
        <p className="text-muted-foreground">
          <bdi className="font-medium text-foreground">{p.books.company.name}</bdi>
          {current ? " is locked through " + displayDate(current) + "." : " has no date lock."}
        </p>
        {!unlock && (
          <label className={labelClass}>
            Lock through (inclusive)
            <DateField
              nativeInput
              type="date"
              max={today()}
              value={through}
              required
              disabled={p.busy}
              onChange={(e) => setThrough(e.target.value)}
            />
            <span className="font-normal text-muted-foreground">
              Block new postings, reversals and voids dated on or before this day.
            </span>
          </label>
        )}
        <label className={labelClass}>
          <span className="flex justify-between">
            Reason for change
            <span className="font-normal text-muted-foreground">{reason.length}/300</span>
          </span>
          <textarea
            className={textBox}
            rows={3}
            required
            maxLength={300}
            disabled={p.busy}
            placeholder="This reason will appear in audit history."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {reopening && (
          <label
            key={through}
            className="flex items-start gap-2 rounded-lg bg-quiet p-3 text-[13px]"
          >
            <input
              type="checkbox"
              className="mt-1 shrink-0 accent-[#e8541d]"
              required
              disabled={p.busy}
            />
            {unlock
              ? "I confirm that all dates can be reopened for posting."
              : "I confirm that dates after " +
                displayDate(through) +
                " can be reopened for posting."}
          </label>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={p.busy} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={reopening ? "destructive" : "default"}
            disabled={p.busy || !valid}
          >
            {p.busy ? "Saving…" : title}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DateLock(p: ScreenProps) {
  const [info, setInfo] = useState(false);
  const current = p.books.company.lockedThrough;
  const [mode, setMode] = useState<"change" | "unlock">();
  const Icon = current ? LockKeyhole : LockKeyholeOpen;
  return (
    <>
      <div className="audit-lock">
        <Icon size={19} />
        <div>
          <h2>{current ? "Locked through " + displayDate(current) : "All dates open"}</h2>
          <Button size="compact" variant="ghost-muted" onClick={() => setInfo(true)}>
            <Info /> More info
          </Button>
          {info && (
            <Modal title="Date locks" close={() => setInfo(false)}>
              <p>
                A date lock blocks new postings, reversals and voids on or before the chosen date.
                Drafts, bank reconciliation and profile edits stay available.
              </p>
            </Modal>
          )}
        </div>
        {!p.member && (
          <div className="ac-tools">
            {current && (
              <button className="ac-btn" disabled={p.busy} onClick={() => setMode("unlock")}>
                Unlock
              </button>
            )}
            <button className="ac-btn primary" disabled={p.busy} onClick={() => setMode("change")}>
              {current ? "Change date lock" : "Set date lock"}
            </button>
          </div>
        )}
      </div>
      {mode && (
        <LockDialog
          p={p}
          unlock={mode === "unlock"}
          close={() => {
            if (!p.busy) setMode(undefined);
          }}
        />
      )}
    </>
  );
}

const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });
const time = new Intl.DateTimeFormat("en-GB", { timeStyle: "medium" });

function EventTable({
  events,
  go,
  lookup,
}: {
  events: AuditEvent[];
  go: ScreenProps["go"];
  lookup: ReturnType<typeof recordLinks>;
}) {
  return (
    <PagedRegister rows={events} label="Audit history pages">
      {(visible) => (
        <div className="ac-grid audit-grid" tabIndex={0}>
          <table aria-label="Audit history">
            <thead>
              <tr>
                <th scope="col">Recorded (local)</th>
                <th scope="col">Action</th>
                <th scope="col">Record and details</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((event) => {
                const date = new Date(event.created);
                const links = lookup(event);
                return (
                  <tr key={event.revision}>
                    <td>
                      <time dateTime={event.created}>
                        {day.format(date)}
                        <small>{time.format(date)}</small>
                      </time>
                    </td>
                    <td>
                      <span className="font-medium">{actionLabel(event.action)}</span>
                      <small>Revision {event.revision}</small>
                    </td>
                    <td className="audit-detail">
                      {links.length > 0 && (
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          {links.map(({ route, label }) => (
                            <button
                              key={"id" in route ? route.id : route.page}
                              className="ac-link"
                              onClick={() => go(route)}
                            >
                              <bdi>{label}</bdi>
                              <ArrowUpRight size={14} />
                            </button>
                          ))}
                        </div>
                      )}
                      {event.detail && (
                        <p dir="auto">
                          {event.detail.replace(
                            /^Staff actor \{"username":"([a-z0-9._-]+)","role":"(accountant|clerk|viewer)","id":"[^"]+"\}/,
                            "Staff · $1 ($2)",
                          )}
                        </p>
                      )}
                      {event.target && <small className="audit-id">{event.target}</small>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </PagedRegister>
  );
}

const initialFilters = { query: "", action: "", from: "", to: "" };

function HistoryView(p: ScreenProps) {
  const { company, audit } = p.books;
  const lookup = useMemo(() => recordLinks(p.books), [p.books]);
  const [filters, setFilters] = useState(initialFilters);
  const { query, action, from, to } = filters;
  const normalized = query.trim().toLowerCase();
  const search = useDeferredValue(normalized);
  const invalid = !!(from && to && from > to);
  const options = useMemo(() => {
    const names = new Set<string>();
    for (const event of audit) names.add(event.action);
    return [...names].sort((a, b) => actionLabel(a).localeCompare(actionLabel(b)));
  }, [audit]);
  const candidates = useMemo(() => {
    if (invalid) return [];
    if (!action && !from && !to) return audit.toReversed();
    const start = Date.parse(from + "T00:00:00");
    const end = Date.parse(to + "T23:59:59.999");
    return audit
      .filter((event) => {
        if (action && event.action !== action) return false;
        if (from || to) {
          const recorded = Date.parse(event.created);
          if (recorded < start || recorded > end) return false;
        }
        return true;
      })
      .reverse();
  }, [audit, action, from, to, invalid]);
  const searching = !!search;
  const searchText = useMemo(() => {
    if (!searching) return null;
    return candidates.map((event) =>
      [
        event.revision,
        event.action,
        actionLabel(event.action),
        event.target,
        event.detail,
        ...lookup(event).map((link) => link.label),
      ]
        .join(" ")
        .toLowerCase(),
    );
  }, [candidates, lookup, searching]);
  const events = useMemo(
    () =>
      searchText
        ? candidates.filter((_, index) => searchText[index]!.includes(search))
        : candidates,
    [candidates, searchText, search],
  );
  const actions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.action, (counts.get(event.action) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [events]);
  return (
    <section className="ac audit-history">
      <header className="ac-row">
        <h1>Audit history</h1>
        <button
          className="ac-btn"
          disabled={!events.length || invalid || search !== normalized}
          onClick={() => exportHistory(events, company.name)}
        >
          <Download size={15} />
          Export CSV
        </button>
      </header>
      <DateLock {...p} />
      <div className="ac-row">
        <div className="ac-tools audit-filters">
          <label className="ac-search">
            <Search size={16} />
            <input
              type="search"
              aria-label="Search audit history"
              placeholder="Search audit history"
              value={query}
              onChange={(e) => setFilters({ ...filters, query: e.target.value })}
            />
          </label>
          <ControlSelect
            aria-label="Filter by action"
            value={action}
            onChange={(e) => setFilters({ ...filters, action: e.target.value })}
          >
            <option value="">All actions</option>
            {options.map((item) => (
              <option value={item} key={item}>
                {actionLabel(item)}
              </option>
            ))}
          </ControlSelect>
          <label>
            From
            <DateField
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFilters({ ...filters, from: e.target.value })}
            />
          </label>
          <label>
            To
            <DateField
              type="date"
              value={to}
              min={from}
              onChange={(e) => setFilters({ ...filters, to: e.target.value })}
            />
          </label>
          {(query || action || from || to) && (
            <button className="ac-link" onClick={() => setFilters(initialFilters)}>
              Clear filters
            </button>
          )}
        </div>
        <small role="status">
          {events.length} {events.length === 1 ? "event" : "events"}
        </small>
      </div>
      {!action && actions.length > 1 && (
        <section className="audit-actions" aria-label="Matching actions">
          <small>{actions.length} actions</small>
          <div>
            {actions.map(([name, count]) => (
              <button
                key={name}
                className="ac-btn"
                onClick={() => setFilters({ ...filters, action: name })}
              >
                {actionLabel(name)} <span>{count}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {invalid ? (
        <p role="alert">End date must be on or after the start date.</p>
      ) : events.length ? (
        <EventTable
          key={JSON.stringify([search, action, from, to])}
          events={events}
          go={p.go}
          lookup={lookup}
        />
      ) : (
        <div className="ac-empty">
          <History size={24} />
          <h2>{audit.length ? "No matching events" : "No activity yet"}</h2>
          <p>
            {audit.length
              ? "Try another search or clear the filters."
              : "Changes to this company will appear here."}
          </p>
        </div>
      )}
    </section>
  );
}

export function AuditPage(p: ScreenProps) {
  return <HistoryView key={p.books.company.id} {...p} />;
}
