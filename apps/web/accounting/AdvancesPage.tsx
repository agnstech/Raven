import { canPost } from "./members";
import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Check, Plus, Printer, Search, Undo2, Wallet } from "lucide-react";
import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { DateField } from "./DateField";
import { PagedRegister } from "./PagedRegister";
import {
  availableAdvance,
  type Advance,
  type AdvanceCommand,
  type AdvanceEvent,
} from "./advances.ts";
import { displayDate, today, type Invoice, type Route, type ScreenProps } from "./books.ts";
import { formatPaise as money, outstanding } from "./financialStatements.ts";
import { decimal, rateText } from "./inventory.ts";
import "./accounts.css";
import "./billing.css";
import "./advances.css";

type AdvanceRoute = Extract<Route, { page: "advances" }>;
type Kind = Advance["kind"];
const register = { page: "advances" } as const;
// The shell remounts on navigation. Keep filters only for the exact register/detail round trip.
const registerVisits = new WeakMap<
  AdvanceRoute,
  {
    origin: AdvanceRoute;
    query: string;
    kind: Kind | "";
    status: string;
  }
>();
const notice = "Raven records payments and does not calculate GST on advances.";
const methodName = (method: Advance["method"]) => (method === "bank" ? "Bank / UPI" : "Cash");
const partyRole = (kind: Kind) => (kind === "sale" ? "customer" : "supplier");
const docName = (kind: Kind) => (kind === "sale" ? "invoice" : "bill");

function Status({ advance }: { advance: Advance }) {
  if (advance.reversed) return <span className="ac-tag">Reversed</span>;
  const left = availableAdvance(advance);
  if (!left) return <span className="ac-tag">Closed</span>;
  return (
    <span className="ac-tag Received">{left === advance.amount ? "Available" : "Partial"}</span>
  );
}

function Register({
  p,
  route,
  invoice,
}: {
  p: ScreenProps;
  route: AdvanceRoute;
  invoice?: Invoice;
}) {
  const { books, go } = p;
  const visit = registerVisits.get(route);
  const [query, search] = useState(visit?.query ?? "");
  const [kind, setKind] = useState<Kind | "">(visit?.kind ?? invoice?.kind ?? route.kind ?? "");
  const [status, setStatus] = useState(visit?.status ?? (invoice ? "available" : ""));
  const partyId = invoice?.partyId ?? route.partyId;
  const parties = new Map(books.parties.map((party) => [party.id, party.name]));
  const term = query.trim().toLowerCase();
  const numbers = term ? new Map(books.invoices.map((doc) => [doc.id, doc.number])) : undefined;
  const matches = (text?: string) => text?.toLowerCase().includes(term);
  const totals = { sale: 0n, purchase: 0n };
  const rows = (books.advances ?? [])
    .filter((a) => {
      if ((partyId && a.partyId !== partyId) || (kind && a.kind !== kind)) return false;
      const available = availableAdvance(a);
      if (status && status !== (a.reversed ? "reversed" : available ? "available" : "closed"))
        return false;
      if (
        term &&
        ![
          parties.get(a.partyId),
          a.reference,
          a.date,
          displayDate(a.date),
          methodName(a.method),
        ].some(matches) &&
        !a.events.some(
          (e) => matches(e.reference) || (e.type === "apply" && matches(numbers?.get(e.invoiceId))),
        )
      )
        return false;
      totals[a.kind] += BigInt(available);
      return true;
    })
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date));
  const party = partyId && parties.get(partyId);
  const canApply = invoice && outstanding(invoice) > 0;
  const newAdvance: AdvanceRoute = {
    ...register,
    create: true,
    ...(partyId && { partyId }),
    ...(kind && { kind }),
  };
  function clearFilters() {
    search("");
    if (!invoice) {
      setKind("");
      setStatus("");
    }
  }
  function openAdvance(id: string) {
    const detail = { ...route, id };
    const visit = { origin: { ...route }, query, kind, status };
    registerVisits.set(detail, visit);
    registerVisits.set(visit.origin, visit);
    go(detail);
  }
  return (
    <div className="ac av">
      {invoice ? (
        <div>
          <InlineButton tone="muted" onClick={() => go({ page: "invoice", id: invoice.id })}>
            <ArrowLeft size={14} /> {invoice.number}
          </InlineButton>
        </div>
      ) : (
        partyId && (
          <div>
            <InlineButton tone="muted" onClick={() => go(register)}>
              <ArrowLeft size={14} /> All advances
            </InlineButton>
          </div>
        )
      )}
      <header className="ac-row">
        <div>
          <h1>{invoice ? "Apply advance" : "Advances & refunds"}</h1>
          <small>
            {invoice ? (
              <>
                <bdi>{invoice.party.name}</bdi> · {invoice.number} · {money(outstanding(invoice))}{" "}
                due
              </>
            ) : party ? (
              <bdi>{party}</bdi>
            ) : (
              "Payments received from customers or paid to suppliers in advance"
            )}
          </small>
        </div>
        {!invoice && (
          <Button disabled={!canPost(p.member)} onClick={() => go(newAdvance)}>
            <Plus /> Record advance
          </Button>
        )}
      </header>
      {invoice && !canApply ? (
        <div className="ac-empty">
          <h2>No outstanding balance</h2>
          <p>Only issued invoices and bills with a balance can be settled.</p>
        </div>
      ) : (
        <>
          <div className="av-stats">
            {(["sale", "purchase"] as const).map(
              (side) =>
                (!kind || side === kind) && (
                  <div key={side}>
                    <small>
                      {side === "sale"
                        ? "Customer advances available"
                        : "Supplier advances available"}
                    </small>
                    <strong>{money(totals[side])}</strong>
                  </div>
                ),
            )}
            <div>
              <small>{invoice ? "Applicable advances" : "Matching advances"}</small>
              <strong>{rows.length}</strong>
            </div>
          </div>
          <div className="ac-row">
            {!invoice && (
              <div className="ac-tabs" role="group" aria-label="Advance type">
                {(["", "sale", "purchase"] as const).map((side) => (
                  <button key={side} aria-pressed={kind === side} onClick={() => setKind(side)}>
                    {side === "sale" ? "Customers" : side === "purchase" ? "Suppliers" : "All"}
                  </button>
                ))}
              </div>
            )}
            <div className="ac-tools">
              {rows.length > 0 && (term || (!invoice && (kind || status))) && (
                <InlineButton onClick={clearFilters}>Clear filters</InlineButton>
              )}
              {term && rows.length === 1 && <small>Enter to open</small>}
              <label className="ac-search">
                <Search size={15} />
                <Input
                  unstyled
                  type="search"
                  aria-label="Search advances"
                  placeholder="Contact, reference or document"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Escape") search("");
                    if (e.key === "Enter" && rows.length === 1 && rows[0]) openAdvance(rows[0].id);
                  }}
                />
              </label>
              {!invoice && (
                <ControlSelect
                  aria-label="Advance status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="">All statuses</option>
                  <option value="available">Available balance</option>
                  <option value="closed">Closed</option>
                  <option value="reversed">Reversed</option>
                </ControlSelect>
              )}
            </div>
          </div>
          {!rows.length && (
            <div className="ac-empty">
              <Wallet />
              {term || (!invoice && (status || kind)) ? (
                <>
                  <h2>No matching advances</h2>
                  <InlineButton onClick={clearFilters}>Clear filters</InlineButton>
                </>
              ) : invoice ? (
                <>
                  <h2>No advances available</h2>
                  <p>
                    There is no unused {partyRole(invoice.kind)} advance for{" "}
                    <bdi>{invoice.party.name}</bdi>.
                  </p>
                  <Button
                    variant="outline"
                    disabled={!canPost(p.member)}
                    onClick={() => go(newAdvance)}
                  >
                    Record advance
                  </Button>
                </>
              ) : (
                <>
                  <h2>No advances yet</h2>
                  <p>
                    Record a payment now. Apply it to an issued invoice or bill later, or refund the
                    unused balance.
                  </p>
                </>
              )}
            </div>
          )}
          <PagedRegister
            label="Advance pages"
            rows={rows}
            key={JSON.stringify([kind, status, term])}
          >
            {(visible) => (
              <div
                className="ac-grid av-register"
                role="region"
                aria-label="Advances register"
                tabIndex={0}
              >
                <table aria-label="Advances">
                  <thead>
                    <tr>
                      <th>Contact</th>
                      <th>Date &amp; method</th>
                      <th className="av-reference">Reference</th>
                      <th className="ac-num">Original</th>
                      <th className="ac-num">Available</th>
                      <th>{invoice ? "Action" : "Status"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <InlineButton onClick={() => openAdvance(a.id)}>
                            <bdi>{parties.get(a.partyId) ?? "Unknown contact"}</bdi>
                          </InlineButton>
                          <small>{a.kind === "sale" ? "Customer" : "Supplier"}</small>
                        </td>
                        <td>
                          {displayDate(a.date)}
                          <small>{methodName(a.method)}</small>
                          <small className="av-compact">{a.reference}</small>
                        </td>
                        <td className="av-reference">
                          <bdi>{a.reference || "—"}</bdi>
                        </td>
                        <td className="ac-num">{money(a.amount)}</td>
                        <td className="ac-num">{money(availableAdvance(a))}</td>
                        <td>
                          {invoice ? (
                            <Button size="sm" onClick={() => openAdvance(a.id)}>
                              Apply <ArrowRight />
                            </Button>
                          ) : (
                            <Status advance={a} />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </PagedRegister>
        </>
      )}
      <small>{notice}</small>
    </div>
  );
}

type Entry =
  | { mode: "record"; route: AdvanceRoute }
  | { mode: "apply"; advance: Advance; invoice?: Invoice }
  | { mode: "refund"; advance: Advance };

function Editor({ p, entry, back }: { p: ScreenProps; entry: Entry; back: () => void }) {
  const { books, busy } = p;
  const advance = entry.mode === "record" ? undefined : entry.advance;
  const target = entry.mode === "apply" ? entry.invoice : undefined;
  const applying = entry.mode === "apply";
  const refund = entry.mode === "refund";
  const initial = entry.mode === "record" ? entry.route : entry.advance;
  const [partyId, setPartyId] = useState(initial.partyId ?? "");
  const party = books.parties.find((item) => item.id === partyId);
  const [kind, setKind] = useState<Kind>(
    initial.kind ?? (party?.role === "supplier" ? "purchase" : "sale"),
  );
  const [invoiceId, setInvoiceId] = useState(target?.id ?? "");
  const [method, setMethod] = useState<Advance["method"]>(advance?.method ?? "bank");
  const [date, setDate] = useState(today);
  const [validDate, setValidDate] = useState(true);
  const [reference, setReference] = useState("");
  const [review, setReview] = useState(false);
  const [failure, setFailure] = useState("");
  const role = partyRole(kind);
  const sale = kind === "sale";
  const noun = docName(kind);
  const documents = applying
    ? books.invoices
        .filter(
          (doc) =>
            doc.company.id === books.company.id &&
            doc.kind === kind &&
            doc.partyId === partyId &&
            doc.status === "issued" &&
            outstanding(doc) > 0 &&
            (!target || doc.id === target.id),
        )
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    : [];
  const invoice = documents.find((doc) => doc.id === invoiceId);
  const available = advance ? availableAdvance(advance) : 0;
  const limit = invoice ? Math.min(available, outstanding(invoice)) : available;
  const [value, setValue] = useState(() => (refund || invoice ? rateText(limit) : ""));
  const amount = decimal(value.trim());
  const invalidAmount = !Number.isSafeInteger(amount) || amount <= 0;
  const exceeds = !!advance && amount > limit;
  const now = today();
  const earliest = invoice && advance && invoice.date > advance.date ? invoice.date : advance?.date;
  const lock = books.company.lockedThrough;
  const locked = lock && date && date <= lock;
  const title = applying ? "Apply advance" : refund ? "Refund advance" : "Record advance";
  const action = applying ? "application" : refund ? "refund" : "advance";
  const amountLabel = applying
    ? "Amount to apply"
    : refund
      ? "Refund amount"
      : sale
        ? "Amount received"
        : "Amount paid";
  const direction = applying ? "for" : sale !== refund ? "from" : "to";
  const validParty = party && (advance || party.role === role || party.role === "both");
  const ready =
    validParty &&
    (!applying || invoice) &&
    !invalidAmount &&
    !exceeds &&
    validDate &&
    date &&
    date <= now &&
    (!earliest || date >= earliest) &&
    !locked;
  function close() {
    if (busy) return;
    setReview(false);
    setFailure("");
  }
  async function confirm() {
    if (!review || !ready || busy) return;
    const movement = { amount, date, reference: reference.trim() };
    let command: AdvanceCommand;
    if (entry.mode === "apply") {
      if (!invoice) return;
      command = { type: "applyAdvance", id: entry.advance.id, invoiceId: invoice.id, ...movement };
    } else if (entry.mode === "refund") {
      command = { type: "refundAdvance", id: entry.advance.id, method, ...movement };
    } else {
      command = { type: "recordAdvance", partyId, kind, method, ...movement };
    }
    setFailure("");
    try {
      const next = await p.save(command);
      if (target) p.go({ page: "invoice", id: target.id });
      else if (advance) back();
      else {
        const created = next.advances?.at(-1);
        p.go(created ? { ...register, id: created.id } : register);
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not save the " + action + ".");
    }
  }
  const after = (
    <div className="av-stats" aria-live="polite">
      <div>
        <small>Available after {advance ? action : "recording"}</small>
        <strong>
          {invalidAmount || exceeds ? "—" : money(advance ? available - amount : amount)}
        </strong>
      </div>
      {invoice && (
        <div>
          <small>{invoice.number} due after application</small>
          <strong>{invalidAmount || exceeds ? "—" : money(outstanding(invoice) - amount)}</strong>
        </div>
      )}
    </div>
  );
  return (
    <div className="ac av">
      <div>
        <InlineButton tone="muted" disabled={busy} onClick={back}>
          <ArrowLeft size={14} />{" "}
          {target ? "Applicable advances" : advance ? "Advance details" : "Advances"}
        </InlineButton>
      </div>
      <header className="ac-row">
        <div>
          <h1>{title}</h1>
          {advance && (
            <small>
              <bdi>{party?.name}</bdi> · {displayDate(advance.date)} · {methodName(advance.method)}
              {advance.reference && (
                <>
                  {" "}
                  · <bdi>{advance.reference}</bdi>
                </>
              )}
            </small>
          )}
        </div>
        {advance ? (
          <div>
            <small>Available</small>
            <strong className="av-amount">{money(available)}</strong>
          </div>
        ) : (
          <div className="ac-tabs" role="group" aria-label="Advance type">
            {(["sale", "purchase"] as const).map((side) => (
              <button
                key={side}
                disabled={busy}
                aria-pressed={side === kind}
                onClick={() => {
                  if (side === kind) return;
                  setKind(side);
                  if (party?.role !== "both") setPartyId("");
                }}
              >
                {side === "sale" ? "Customer advance" : "Supplier advance"}
              </button>
            ))}
          </div>
        )}
      </header>
      {advance && (!available || (applying && !documents.length)) ? (
        <div className="ac-empty">
          <h2>{!available ? "No available balance" : "No open " + noun + "s"}</h2>
          <p>
            {!available
              ? "This advance has no balance left to use."
              : "Only issued " + noun + "s with a balance for this " + role + " can be settled."}
          </p>
          <Button variant="outline" onClick={back}>
            Go back
          </Button>
        </div>
      ) : (
        <form
          className="av-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) setReview(true);
          }}
        >
          <div className="av-fields" data-applying={applying}>
            {!advance && (
              <div className="av-wide">
                <div className="ac-row">
                  <span>{sale ? "Customer" : "Supplier"}</span>
                  <InlineButton
                    disabled={busy}
                    onClick={() =>
                      p.editParty(
                        undefined,
                        (saved) => {
                          setPartyId(saved.id);
                          if (saved.role !== "both")
                            setKind(saved.role === "supplier" ? "purchase" : "sale");
                        },
                        role,
                      )
                    }
                  >
                    <Plus size={14} /> New {role}
                  </InlineButton>
                </div>
                <ControlSelect
                  aria-label={sale ? "Customer" : "Supplier"}
                  value={validParty ? partyId : ""}
                  disabled={busy}
                  onChange={(e) => setPartyId(e.target.value)}
                >
                  <option value="">Choose a {role}</option>
                  {books.parties
                    .filter((item) => item.role === role || item.role === "both")
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                        {item.taxId || item.phone ? " · " + (item.taxId || item.phone) : ""}
                      </option>
                    ))}
                </ControlSelect>
              </div>
            )}
            {applying && (
              <label className="av-wide">
                {sale ? "Sales invoice" : "Purchase bill"}
                <ControlSelect
                  aria-label={sale ? "Sales invoice" : "Purchase bill"}
                  value={invoice?.id ?? ""}
                  disabled={busy || !!target}
                  onChange={(e) => {
                    const selected = documents.find((doc) => doc.id === e.target.value);
                    setInvoiceId(e.target.value);
                    setValue(selected ? rateText(Math.min(outstanding(selected), available)) : "");
                  }}
                >
                  <option value="">Select an unpaid {noun}</option>
                  {documents.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.number} · {displayDate(doc.date)} · {money(outstanding(doc))} due
                      {doc.reference && " · " + doc.reference}
                    </option>
                  ))}
                </ControlSelect>
              </label>
            )}
            <label>
              {amountLabel} (₹)
              <Input
                nativeInput
                size="lg"
                required
                inputMode="decimal"
                placeholder="0.00"
                value={value}
                disabled={busy || (applying && !invoice)}
                aria-invalid={!!value && (invalidAmount || exceeds)}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            <label>
              {applying ? "Application date" : refund ? "Refund date" : "Payment date"}
              <DateField
                size="lg"
                required
                min={earliest}
                max={now}
                value={date}
                disabled={busy}
                onValidityChange={setValidDate}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            {!applying && (
              <label>
                Method
                <ControlSelect
                  aria-label="Method"
                  value={method}
                  disabled={busy}
                  onChange={(e) => setMethod(e.target.value === "cash" ? "cash" : "bank")}
                >
                  <option value="bank">Bank / UPI</option>
                  <option value="cash">Cash</option>
                </ControlSelect>
              </label>
            )}
            <label className="av-wide">
              Reference (optional)
              <Input
                nativeInput
                size="lg"
                disabled={busy}
                maxLength={200}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={
                  applying
                    ? "Allocation note"
                    : method === "bank"
                      ? "UTR or transaction ID"
                      : "Receipt number or note"
                }
              />
            </label>
            {advance && (!applying || invoice) && (
              <div className="av-wide">
                <InlineButton disabled={busy} onClick={() => setValue(rateText(limit))}>
                  Use maximum · {money(limit)}
                </InlineButton>
              </div>
            )}
            {value && (invalidAmount || exceeds) && (
              <p className="av-wide" role="alert">
                {invalidAmount
                  ? "Enter a positive amount with up to two decimal places."
                  : "Enter no more than " + money(limit) + "."}
              </p>
            )}
            {locked && (
              <p className="av-wide" role="alert">
                Books are locked through {displayDate(lock)}.
              </p>
            )}
          </div>
          {after}
          <div className="ac-row">
            <small>
              {applying
                ? "Applying an advance reduces the balance without another payment."
                : notice}
            </small>
            <div className="ac-tools">
              <Button variant="outline" disabled={busy} onClick={back}>
                Cancel
              </Button>
              <Button type="submit" disabled={!ready || busy}>
                Review {action} <ArrowRight />
              </Button>
            </div>
          </div>
        </form>
      )}
      {review && party && (
        <Modal title={"Review " + action} close={close}>
          <div className="av-review">
            <div>
              <strong>
                {money(amount)} {direction} <bdi>{party.name}</bdi>
              </strong>
              <p>
                {displayDate(date)} · {invoice ? invoice.number : methodName(method)}
                {reference.trim() && (
                  <>
                    {" "}
                    · <bdi>{reference.trim()}</bdi>
                  </>
                )}
              </p>
            </div>
            {advance && (
              <p>
                Advance of {money(advance.amount)} on {displayDate(advance.date)}
                {advance.reference && (
                  <>
                    {" "}
                    · <bdi>{advance.reference}</bdi>
                  </>
                )}
              </p>
            )}
            {after}
            <p>
              {applying
                ? "This reduces the amount due without moving money."
                : "Confirm only a completed " + (refund ? "refund" : "payment") + ". " + notice}
            </p>
            {(failure || !ready) && (
              <p role="alert">
                {failure || "The balance or contact changed. Review the details again."}
              </p>
            )}
            <div className="ac-tools justify-end">
              <Button variant="outline" data-initial-focus disabled={busy} onClick={close}>
                Edit
              </Button>
              <Button disabled={busy || !ready} onClick={() => void confirm()}>
                <Check /> {title}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Detail({ p, advance }: { p: ScreenProps; advance: Advance }) {
  const { books, busy: saving, go } = p;
  const busy = saving || !canPost(p.member);
  const [mode, setMode] = useState<"apply" | "refund">();
  const [reverseId, setReverseId] = useState("");
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState("");
  const party = books.parties.find((item) => item.id === advance.partyId);
  const docs = new Map(books.invoices.map((doc) => [doc.id, doc]));
  const sale = advance.kind === "sale";
  const available = availableAdvance(advance);
  const active = advance.events.filter((event) => !event.reversed);
  const applied = active.reduce((sum, e) => sum + (e.type === "apply" ? e.amount : 0), 0);
  const refunded = active.reduce((sum, e) => sum + (e.type === "refund" ? e.amount : 0), 0);
  const lock = books.company.lockedThrough ?? "";
  const original = reverseId === advance.id;
  const selected = original ? advance : advance.events.find((e) => e.id === reverseId);
  const reversing = selected && "type" in selected ? selected : undefined;
  const name = reversing ? (reversing.type === "apply" ? "application" : "refund") : "advance";
  const canReverse =
    selected &&
    !selected.reversed &&
    !advance.reversed &&
    selected.date > lock &&
    (!original || !active.length);
  const title = sale ? "Customer advance" : "Supplier advance";
  function close() {
    if (busy) return;
    setReverseId("");
    setReason("");
    setFailure("");
  }
  async function reverse() {
    if (busy || !canReverse || !reason.trim()) return;
    setFailure("");
    try {
      await p.save({
        type: "reverseAdvance",
        id: advance.id,
        ...(original ? {} : { eventId: reverseId }),
        reason: reason.trim(),
      });
      close();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to reverse this entry.");
    }
  }
  if (mode) return <Editor p={p} entry={{ mode, advance }} back={() => setMode(undefined)} />;

  function historyRow(item: Advance | AdvanceEvent) {
    const event = "type" in item ? item : undefined;
    const invoice = event?.type === "apply" ? docs.get(event.invoiceId) : undefined;
    const action = event
      ? event.type === "apply"
        ? "Application"
        : "Refund"
      : sale
        ? "Received"
        : "Paid";
    return (
      <tr key={item.id}>
        <td>{displayDate(item.date)}</td>
        <td>
          {action} ·{" "}
          {invoice ? (
            <InlineButton onClick={() => go({ page: "invoice", id: invoice.id })}>
              {invoice.number}
              <ArrowRight size={12} />
            </InlineButton>
          ) : "method" in item ? (
            methodName(item.method)
          ) : (
            "Unavailable document"
          )}
          {item.reference && (
            <small>
              <bdi>{item.reference}</bdi>
            </small>
          )}
        </td>
        <td className="ac-num">{money(item.amount)}</td>
        <td className="ac-num">
          {item.reversed ? (
            <span className="ac-tag">Reversed</span>
          ) : item.date <= lock ? (
            <small>Period locked</small>
          ) : !event && active.length ? (
            <small>In use</small>
          ) : (
            <InlineButton tone="destructive" disabled={busy} onClick={() => setReverseId(item.id)}>
              <Undo2 size={14} /> Reverse{" "}
              {event ? (event.type === "apply" ? "application" : "refund") : "advance"}
            </InlineButton>
          )}
        </td>
      </tr>
    );
  }

  return (
    <div className="ac av">
      <div>
        <InlineButton
          tone="muted"
          onClick={() =>
            go(
              p.route.page === "advances"
                ? (registerVisits.get(p.route)?.origin ?? register)
                : register,
            )
          }
        >
          <ArrowLeft size={14} /> Advance register
        </InlineButton>
      </div>
      <header className="ac-row">
        <div>
          <div className="ac-tools">
            <h1>{title}</h1>
            <Status advance={advance} />
          </div>
          {party && (
            <InlineButton onClick={() => go({ page: "party", id: party.id })}>
              <bdi>{party.name}</bdi>
              <ArrowRight size={14} />
            </InlineButton>
          )}
        </div>
        <div className="ac-tools">
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> Print / Save PDF
          </Button>
          {available > 0 && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setMode("refund")}>
                Refund advance
              </Button>
              <Button disabled={busy} onClick={() => setMode("apply")}>
                Apply advance <ArrowRight />
              </Button>
            </>
          )}
        </div>
      </header>
      <div className="av-stats">
        <div>
          <small>Original amount</small>
          <strong>{money(advance.amount)}</strong>
        </div>
        <div>
          <small>Applied</small>
          <strong>{money(applied)}</strong>
        </div>
        <div>
          <small>Refunded</small>
          <strong>{money(refunded)}</strong>
        </div>
        <div>
          <small>Available</small>
          <strong>{money(available)}</strong>
        </div>
      </div>
      <section className="grid min-w-0 gap-3">
        <h2>Advance history</h2>
        <div className="ac-grid av-history" role="region" aria-label="Advance history" tabIndex={0}>
          <table aria-label="Advance history">
            <thead>
              <tr>
                <th>Date</th>
                <th>Entry &amp; reference</th>
                <th className="ac-num">Amount</th>
                <th className="ac-num">Correction</th>
              </tr>
            </thead>
            <tbody>
              {historyRow(advance)}
              {advance.events.map(historyRow)}
            </tbody>
          </table>
        </div>
        {active.length > 0 && (
          <small>
            Reverse active applications and refunds before reversing the original advance.
          </small>
        )}
        <small>{notice}</small>
      </section>
      {typeof document !== "undefined" &&
        createPortal(
          <div className="bl-print">
            <article className="bl-paper bl-minimal av-paper">
              <header className="bl-mast">
                <div>
                  <h2>{sale ? "Advance receipt" : "Advance payment"}</h2>
                  <p>
                    {displayDate(advance.date)} · {methodName(advance.method)}
                  </p>
                </div>
                {advance.reversed && <b>REVERSED</b>}
              </header>
              <div className="bl-address">
                <div>
                  <small>Business</small>
                  <strong>{books.company.name}</strong>
                  <p>{books.company.address}</p>
                </div>
                <div>
                  <small>{sale ? "Received from" : "Paid to"}</small>
                  <strong>{party?.name}</strong>
                  <p>{party?.address}</p>
                </div>
              </div>
              <div className="bl-dates">
                <div>
                  <small>Advance amount</small>
                  <strong>{money(advance.amount)}</strong>
                </div>
                <div>
                  <small>Reference</small>
                  {advance.reference || advance.id}
                </div>
                <div>
                  <small>Available on {displayDate(today())}</small>
                  {money(available)}
                </div>
              </div>
              {!!advance.events.length && (
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Entry</th>
                      <th>Reference</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {advance.events.map((event) => (
                      <tr key={event.id}>
                        <td>{displayDate(event.date)}</td>
                        <td>
                          {event.type === "apply"
                            ? docs.get(event.invoiceId)?.number
                            : "Refund · " + methodName(event.method)}
                          {event.reversed && " (reversed)"}
                        </td>
                        <td>{event.reference || "—"}</td>
                        <td>{money(event.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <footer>Payment record · INR · GST on advances is not calculated.</footer>
            </article>
          </div>,
          document.body,
        )}
      {reverseId && selected && (
        <Modal title={"Reverse " + name + "?"} role="alertdialog" close={close}>
          <div className="av-review">
            <div>
              <strong>
                {money(selected.amount)} · <bdi>{party?.name}</bdi>
              </strong>
              <p>
                {displayDate(selected.date)} ·{" "}
                {"method" in selected
                  ? methodName(selected.method)
                  : docs.get(selected.invoiceId)?.number}
                {selected.reference && (
                  <>
                    {" "}
                    · <bdi>{selected.reference}</bdi>
                  </>
                )}
              </p>
            </div>
            <p>
              {original ? (
                "This removes the original advance and offsets the recorded payment."
              ) : (
                <>
                  This restores {money(selected.amount)} to the available advance.
                  {reversing?.type === "apply" && (
                    <>
                      {" "}
                      The amount due on {docs.get(reversing.invoiceId)?.number} increases by the
                      same amount.
                    </>
                  )}
                </>
              )}{" "}
              The correction posts on the original date. No money moves.
            </p>
            <label>
              Reason for reversal
              <Input
                nativeInput
                size="lg"
                value={reason}
                required
                disabled={busy}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why is this entry incorrect?"
              />
            </label>
            {(failure || !canReverse) && (
              <p role="alert">{failure || "This entry can no longer be reversed."}</p>
            )}
            <div className="ac-tools justify-end">
              <Button variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={busy || !canReverse || !reason.trim()}
                onClick={() => void reverse()}
              >
                Reverse {name}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function AdvancesPage(p: ScreenProps) {
  const { route, books, go } = p;
  if (route.page !== "advances") return null;
  const invoice = route.invoiceId
    ? books.invoices.find(
        (doc) => doc.id === route.invoiceId && doc.company.id === books.company.id,
      )
    : undefined;
  const advance = route.id ? books.advances?.find((a) => a.id === route.id) : undefined;
  if (
    (route.invoiceId && !invoice) ||
    (route.id && !advance) ||
    (invoice && advance && (invoice.kind !== advance.kind || invoice.partyId !== advance.partyId))
  ) {
    return (
      <div className="ac ac-empty">
        <h2>{route.invoiceId && !invoice ? "Document unavailable" : "Advance unavailable"}</h2>
        <Button onClick={() => go(register)}>All advances</Button>
      </div>
    );
  }
  if (advance && invoice)
    return (
      <Editor
        p={p}
        entry={{ mode: "apply", advance, invoice }}
        back={() => go(registerVisits.get(route)?.origin ?? { ...register, invoiceId: invoice.id })}
      />
    );
  if (advance) return <Detail p={p} advance={advance} />;
  if (route.create)
    return <Editor p={p} entry={{ mode: "record", route }} back={() => go(register)} />;
  return <Register p={p} route={route} {...(invoice && { invoice })} />;
}
