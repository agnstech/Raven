import { canPost } from "./members";
import { DateField } from "./DateField";
import { useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileMinus2,
  Plus,
  Printer,
  Search,
  Undo2,
} from "lucide-react";
import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  displayDate,
  money,
  today,
  type Details,
  type Invoice,
  type ScreenProps,
} from "./books.ts";
import { Modal, useConfirmation } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { createDraftStore } from "./draftStore";
import {
  earliestNoteDate,
  previewNote,
  remainingQuantities,
  type Note,
  type NoteLineInput,
} from "./notes.ts";
import "./accounts.css";
import "./billing.css";
import "./notes.css";

const register = { page: "notes" } as const;
const title = "Credit & debit notes";
const labels = { credit: "Credit note", debit: "Debit note" };
type Amounts = ReturnType<typeof previewNote>;
type ReturnDraft = { invoiceId: string; date: string; reason: string; quantities: string[] };
const drafts = createDraftStore<ReturnDraft>();

function draftKey(companyId: string, invoiceId: string) {
  return companyId + ":" + invoiceId;
}

function outstanding(invoice: Invoice) {
  return invoice.total - invoice.paid - (invoice.credited ?? 0);
}

function Status({ note }: { note: Note }) {
  return note.reversed ? (
    <span className="ac-tag">Reversed</span>
  ) : (
    <span className="ac-tag Received">Issued</span>
  );
}

function Register({ books, go, member }: ScreenProps) {
  const pending = books.invoices.filter((doc) => drafts.has(draftKey(books.company.id, doc.id)));
  const [query, search] = useState("");
  const [kind, selectKind] = useState("");
  const [status, selectStatus] = useState("");
  const invoices = new Map(books.invoices.map((invoice) => [invoice.id, invoice]));
  const term = query.trim().toLowerCase();
  const matches = books.notes
    .filter((note) => {
      if (kind && kind !== note.kind) return false;
      if (status && (status === "reversed") !== note.reversed) return false;
      const invoice = invoices.get(note.invoiceId);
      return [
        note.number,
        note.reason,
        invoice?.number,
        invoice?.reference,
        invoice?.party.name,
      ].some((text) => text?.toLowerCase().includes(term));
    })
    .reverse();

  return (
    <div className="ac">
      <header className="ac-row">
        <h1>{title}</h1>
        <Button disabled={!canPost(member)} onClick={() => go({ ...register, create: true })}>
          <Plus /> New note
        </Button>
      </header>
      {pending.length > 0 && (
        <div className="ac-tools">
          <small>Unissued returns in this session</small>
          {pending.map((doc) => (
            <InlineButton key={doc.id} onClick={() => go({ ...register, invoiceId: doc.id })}>
              Resume {doc.number}
            </InlineButton>
          ))}
        </div>
      )}
      {books.notes.length > 0 && (
        <div className="ac-row nt-filters">
          <div className="ac-tabs" role="group" aria-label="Note type">
            {["", "credit", "debit"].map((value) => (
              <button key={value} aria-pressed={kind === value} onClick={() => selectKind(value)}>
                {value === "credit" ? "Credit notes" : value === "debit" ? "Debit notes" : "All"}
              </button>
            ))}
          </div>
          <div className="ac-tools">
            <label className="ac-search">
              <Search size={15} />
              <Input
                unstyled
                type="search"
                value={query}
                aria-label="Search notes"
                placeholder="Number, party or reason"
                onChange={(event) => search(event.target.value)}
              />
            </label>
            <ControlSelect
              aria-label="Filter by status"
              value={status}
              onChange={(event) => selectStatus(event.target.value)}
            >
              <option value="">All statuses</option>
              <option value="issued">Issued</option>
              <option value="reversed">Reversed</option>
            </ControlSelect>
          </div>
        </div>
      )}
      {matches.length ? (
        <div role="region" aria-label="Notes register" tabIndex={0} className="ac-grid nt-register">
          <table aria-label={title}>
            <thead>
              <tr>
                <th>Note</th>
                <th>Type</th>
                <th>Party &amp; document</th>
                <th className="nt-reason">Reason</th>
                <th>Status</th>
                <th className="ac-num">Total</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((note) => {
                const invoice = invoices.get(note.invoiceId);
                const open = () => go({ ...register, id: note.id });
                return (
                  <tr key={note.id}>
                    <td>
                      <InlineButton onClick={open}>{note.number}</InlineButton>
                      <small>{displayDate(note.date)}</small>
                    </td>
                    <td>{labels[note.kind]}</td>
                    <td>
                      {invoice ? (
                        <>
                          <button className="text-left font-medium hover:underline" onClick={open}>
                            {invoice.party.name}
                          </button>
                          <small>
                            <InlineButton
                              tone="muted"
                              onClick={() => go({ page: "invoice", id: invoice.id })}
                            >
                              {invoice.number}
                            </InlineButton>
                          </small>
                        </>
                      ) : (
                        "Unavailable"
                      )}
                    </td>
                    <td className="nt-reason">
                      <span className="line-clamp-2">{note.reason}</span>
                    </td>
                    <td>
                      <Status note={note} />
                    </td>
                    <td className="ac-num">{money(note.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ac-empty">
          <FileMinus2 />
          {books.notes.length ? (
            <>
              <h2>No matching notes</h2>
              <InlineButton
                onClick={() => {
                  search("");
                  selectStatus("");
                  selectKind("");
                }}
              >
                Clear filters
              </InlineButton>
            </>
          ) : (
            <>
              <h2>Record a return</h2>
              <p>
                Issue a credit note for a sales return or a debit note for a purchase return. Each
                note reduces the unpaid balance first. Record any excess as a completed refund.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Totals({ amount, mode }: { amount: Amounts; mode: Invoice["taxMode"] }) {
  const half = amount.cgst ?? Math.floor(amount.tax / 2);
  return (
    <div className="bl-summary">
      <div>
        Subtotal<span>{money(amount.subtotal)}</span>
      </div>
      {mode === "local" ? (
        <>
          <div>
            CGST<span>{money(half)}</span>
          </div>
          <div>
            SGST<span>{money(amount.tax - half)}</span>
          </div>
        </>
      ) : (
        mode !== "none" && (
          <div>
            {mode === "interstate" ? "IGST" : "Tax"}
            <span>{money(amount.tax)}</span>
          </div>
        )
      )}
      <div className="bl-total">
        Note total<span>{money(amount.total)}</span>
      </div>
    </div>
  );
}

function ReturnLines({ invoice, amount }: { invoice: Invoice; amount: Amounts }) {
  return (
    <table aria-label="Returned items">
      <thead>
        <tr>
          <th>Item or service</th>
          <th>Qty</th>
          <th>Rate</th>
          {invoice.taxMode !== "none" && <th>Tax</th>}
          <th>Amount</th>
        </tr>
      </thead>
      <tbody>
        {amount.lines.map((line) => {
          const item = invoice.items[line.index]!;
          return (
            <tr key={line.index}>
              <td>
                {item.description}
                {item.hsn && <small>HSN/SAC {item.hsn}</small>}
              </td>
              <td>
                {line.quantity} {item.unit}
              </td>
              <td>{money(item.rate)}</td>
              {invoice.taxMode !== "none" && (
                <td>
                  {money(line.tax)}
                  <small>{item.taxBps / 100}%</small>
                </td>
              )}
              <td>{money(line.subtotal + line.tax)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function BalanceChange({
  invoice,
  amount,
  refund,
  reverse = false,
}: {
  invoice: Invoice;
  amount: Amounts;
  refund?: Note["refund"];
  reverse?: boolean;
}) {
  const before = outstanding(invoice);
  const affectsStock = amount.lines.some((line) => invoice.items[line.index]?.itemId);
  const addsStock = (invoice.kind === "sale") !== reverse;
  return (
    <div className="nt-change">
      <div className="ac-row">
        <span>{invoice.kind === "sale" ? "To receive" : "To pay"}</span>
        <div className="ac-tools">
          {money(before)} <ArrowRight size={14} />
          <strong>
            {money(before + (reverse ? 1 : -1) * (amount.total - (refund?.amount ?? 0)))}
          </strong>
        </div>
      </div>
      <p>
        {affectsStock &&
          (addsStock
            ? "Tracked items will go back into stock. "
            : "Tracked items will leave stock. ")}
        {refund ? (
          <strong>
            {reverse
              ? "Undo recorded refund"
              : invoice.kind === "sale"
                ? "Refund paid to customer"
                : "Refund received from supplier"}{" "}
            / {money(refund.amount)} / {refund.method} / {refund.reference}. This records a
            completed transfer only.
          </strong>
        ) : (
          "No money moves."
        )}
      </p>
    </div>
  );
}

function calculate(invoice: Invoice, notes: Note[], lines: NoteLineInput[]) {
  if (!lines.length) return { amount: null, error: "" };
  try {
    return { amount: previewNote(invoice, notes, lines), error: "" };
  } catch (error) {
    return {
      amount: null,
      error: error instanceof Error ? error.message : "Check the return quantities.",
    };
  }
}

function Editor({ p, source }: { p: ScreenProps; source: Invoice | undefined }) {
  const { request, dialog } = useConfirmation();
  const { books, go, busy, save } = p;
  const now = today();
  const eligible = books.invoices
    .filter((doc) => doc.status === "issued" && doc.date <= now && doc.total > (doc.credited ?? 0))
    .reverse();
  const companyId = books.company.id;
  function load(invoiceId: string): ReturnDraft {
    return (
      drafts.get(draftKey(companyId, invoiceId)) ?? {
        invoiceId,
        date: now,
        reason: "",
        quantities: [],
      }
    );
  }
  const [form, setForm] = useState(() =>
    load(p.route.page === "notes" ? (p.route.invoiceId ?? "") : ""),
  );
  const { invoiceId, date, reason, quantities } = form;
  const key = draftKey(companyId, invoiceId);
  function update(change: Partial<Omit<ReturnDraft, "invoiceId">>) {
    const next = { ...form, ...change };
    setForm(next);
    if (!next.reason && !next.quantities.some(Boolean) && next.date === now) {
      drafts.delete(key);
      return;
    }
    drafts.set(key, next);
  }
  const [review, setReview] = useState(false);
  const [error, fail] = useState("");
  const invoice = eligible.find((doc) => doc.id === invoiceId);
  const kind = invoice?.kind === "sale" ? "credit" : "debit";
  const name = labels[kind].toLowerCase();
  const remaining = invoice ? remainingQuantities(invoice, books.notes) : [];
  const lines = quantities.flatMap((value, index) => {
    if (!value || /^0+$/.test(value)) return [];
    return [{ index, quantity: /^\d+$/.test(value) ? Number(value) : NaN }];
  });
  const { amount, error: problem } = invoice
    ? calculate(invoice, books.notes, lines)
    : { amount: null, error: "" };
  const values = new Map(amount?.lines.map((line) => [line.index, line.subtotal + line.tax]));
  const lock = books.company.lockedThrough;
  const earliest = invoice && earliestNoteDate(invoice, books.notes);
  const dateError = !date
    ? "Enter the note date."
    : invoice && earliest && date < earliest
      ? earliest > invoice.date
        ? "Choose a date on or after the latest active return (" + displayDate(earliest) + ")."
        : "Choose a date on or after " + displayDate(earliest) + "."
      : date > now
        ? "A return cannot be in the future."
        : lock && date <= lock
          ? "Books are locked through " + displayDate(lock) + "."
          : "";
  const [method, setMethod] = useState<"cash" | "bank" | "">("");
  const [reference, setReference] = useState("");
  const [revision, setRevision] = useState(books.revision);
  const excess = invoice && amount ? Math.max(0, amount.total - outstanding(invoice)) : 0;
  const refund =
    excess && method ? { method, amount: excess, reference: reference.trim() } : undefined;
  const ready =
    !!amount &&
    !dateError &&
    !!reason.trim() &&
    (!excess || !!refund?.reference) &&
    (!review || revision === books.revision);

  function discard(next: () => void) {
    if (!drafts.has(key)) return next();
    request({
      title: "Discard this return?",
      description: "You’ll lose the unsaved return details, including the quantities and reason.",
      action: "Discard return",
      destructive: true,
      onConfirm: () => {
        drafts.delete(key);
        next();
      },
    });
  }
  function back() {
    discard(() => go(source ? { page: "invoice", id: source.id } : register));
  }
  function close() {
    if (busy) return;
    fail("");
    setReview(false);
  }
  async function issue() {
    if (!invoice || !ready || busy) return;
    fail("");
    try {
      const next = await save({
        type: "issueNote",
        ...(refund ? { refund } : {}),
        invoiceId: invoice.id,
        date,
        reason: reason.trim(),
        lines,
      });
      drafts.delete(key);
      const note = next.notes.at(-1);
      go(note ? { ...register, id: note.id } : register);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Unable to issue the note.");
    }
  }

  return (
    <div className="ac">
      {dialog}
      <div>
        <InlineButton tone="muted" onClick={back} disabled={busy}>
          <ArrowLeft size={14} /> {source?.number ?? title}
        </InlineButton>
        <h1 className="mt-3">{invoice ? "New " + name : "New note"}</h1>
      </div>
      {eligible.length ? (
        <div className="nt-card nt-fields">
          <label>
            Original invoice or bill
            <ControlSelect
              aria-label="Original invoice or bill"
              value={invoice?.id ?? ""}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value;
                discard(() => {
                  setMethod("");
                  setReference("");
                  setForm(load(next));
                });
              }}
            >
              <option value="">Select an issued document</option>
              {eligible.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.number} · {doc.party.name} · {doc.kind === "sale" ? "Sale" : "Purchase"} ·{" "}
                  {money(outstanding(doc))} due
                </option>
              ))}
            </ControlSelect>
          </label>
          <label>
            Note date
            <DateField
              nativeInput
              size="lg"
              type="date"
              min={earliest}
              max={now}
              value={date}
              onChange={(event) => update({ date: event.target.value })}
              disabled={!invoice || busy}
              required
            />
          </label>
          {invoice ? (
            <>
              {dateError && <p role="alert">{dateError}</p>}
              <label className="nt-wide">
                Reason for return (required)
                <Input
                  size="lg"
                  value={reason}
                  placeholder="Why are these items being returned?"
                  maxLength={500}
                  required
                  disabled={busy}
                  onChange={(event) => update({ reason: event.target.value })}
                />
              </label>
            </>
          ) : (
            <small className="nt-wide">
              {invoiceId && "The selected document is no longer available for a return. "}
              Sales returns create credit notes. Purchase returns create debit notes. Only issued
              documents with returnable value are available.
            </small>
          )}
        </div>
      ) : (
        <div className="ac-empty">
          <FileMinus2 />
          <h2>No returnable invoices or bills</h2>
          <p>Choose an issued document that has not been fully returned.</p>
          <div className="ac-tools">
            <Button variant="outline" onClick={() => go({ page: "sales" })}>
              View sales
            </Button>
            <Button variant="outline" onClick={() => go({ page: "purchases" })}>
              View purchases
            </Button>
          </div>
        </div>
      )}
      {invoice && (
        <>
          <section className="grid min-w-0 gap-3 wrap-anywhere">
            <header className="ac-row">
              <div>
                <h2>Return items</h2>
                <small>
                  {invoice.number} · {displayDate(invoice.date)} · {invoice.party.name}
                </small>
              </div>
              <div className="ac-tools">
                {lines.length > 0 && (
                  <InlineButton
                    tone="muted"
                    disabled={busy}
                    onClick={() => update({ quantities: [] })}
                  >
                    Clear quantities
                  </InlineButton>
                )}
                {remaining.some((quantity) => quantity > 0) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => update({ quantities: remaining.map(String) })}
                  >
                    Return all remaining
                  </Button>
                )}
              </div>
            </header>
            <div
              role="region"
              aria-label="Return quantities"
              tabIndex={0}
              className="ac-grid nt-items"
            >
              <table aria-label="Return quantities">
                <thead>
                  <tr>
                    <th>Item or service</th>
                    <th className="ac-num">Unit rate</th>
                    <th className="ac-num">Available</th>
                    <th>Return qty</th>
                    <th className="ac-num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.items.map((item, index) => {
                    const available = remaining[index]!;
                    const quantity = quantities[index] ?? "";
                    const invalid =
                      !!quantity && (!/^\d+$/.test(quantity) || Number(quantity) > available);
                    const value = values.get(index);
                    return (
                      // oxlint-disable-next-line react/no-array-index-key -- A return line references a fixed index in the issued document.
                      <tr key={index} data-included={value !== undefined}>
                        <td>
                          {item.description}
                          <small>
                            {item.quantity} {item.unit} {kind === "credit" ? "sold" : "purchased"}
                          </small>
                        </td>
                        <td className="ac-num">
                          {money(item.rate)}
                          {invoice.taxMode !== "none" && <small>{item.taxBps / 100}% tax</small>}
                        </td>
                        <td className="ac-num">
                          {available} {item.unit}
                        </td>
                        <td>
                          <Input
                            inputMode="numeric"
                            placeholder="0"
                            value={quantity}
                            aria-label={
                              "Return quantity for line " + (index + 1) + ", " + item.description
                            }
                            aria-invalid={invalid}
                            aria-describedby={invalid ? "nt-error-" + index : undefined}
                            disabled={(!available && !quantity) || busy}
                            onChange={(event) => {
                              const next = quantities.slice();
                              next[index] = event.target.value;
                              update({ quantities: next });
                            }}
                          />
                          {invalid && (
                            <small id={"nt-error-" + index} className="nt-invalid">
                              {!/^\d+$/.test(quantity) ? "Whole units only" : "Max " + available}
                            </small>
                          )}
                        </td>
                        <td className="ac-num">{value === undefined ? "—" : money(value)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {problem && <p role="alert">{problem}</p>}
          </section>
          {excess > 0 && (
            <section className="nt-card grid gap-3">
              <strong>
                {kind === "credit" ? "Refund paid to customer" : "Refund received from supplier"} /{" "}
                {money(excess)}
              </strong>
              <p>Record only a completed transfer on the note date. Raven does not send money.</p>
              <label>
                Refund method
                <ControlSelect
                  value={method}
                  onChange={(e) => setMethod(e.target.value as typeof method)}
                >
                  <option value="">Choose method</option>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                </ControlSelect>
              </label>
              <label>
                Unique transfer or cash receipt reference
                <Input
                  value={reference}
                  maxLength={100}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
            </section>
          )}
          <div className="nt-card nt-summary" aria-live="polite">
            <div>
              <small>Unpaid balance</small>
              <strong>{money(outstanding(invoice))}</strong>
              <small>
                {amount
                  ? money(outstanding(invoice) - amount.total + excess) +
                    " remaining after this note"
                  : "Enter whole quantities up to the available units."}
              </small>
            </div>
            {amount ? (
              <Totals amount={amount} mode={invoice.taxMode} />
            ) : (
              <div className="ac-row">
                <span>Note total</span>
                <strong>—</strong>
              </div>
            )}
          </div>
          <div className="ac-row">
            <small className="nt-review-hint" role="status">
              {dateError ||
                (problem
                  ? "Check the return quantities above."
                  : !amount
                    ? "Enter a return quantity for at least one item."
                    : !reason.trim()
                      ? "Enter a reason to review this note."
                      : "Number assigned on issue")}
            </small>
            <div className="ac-tools">
              <Button variant="outline" onClick={back} disabled={busy}>
                Cancel
              </Button>
              <Button
                disabled={!ready || busy}
                onClick={() => {
                  setRevision(books.revision);
                  setReview(true);
                }}
              >
                Review {name} <ArrowRight />
              </Button>
            </div>
          </div>
          {review && amount && (
            <Modal wide title={"Review " + name} close={close}>
              <div className="nt-review">
                <div>
                  <strong>{invoice.party.name}</strong>
                  <p>
                    {invoice.number} · Note date {displayDate(date)}
                  </p>
                  <p className="mt-2">{reason.trim()}</p>
                </div>
                <ReturnLines invoice={invoice} amount={amount} />
                <Totals amount={amount} mode={invoice.taxMode} />
                <BalanceChange invoice={invoice} amount={amount} refund={refund} />
                {revision !== books.revision && (
                  <p role="alert">Books changed. Edit and review again.</p>
                )}
                {error && <p role="alert">{error}</p>}
                <div className="ac-tools justify-end">
                  <Button variant="outline" disabled={busy} onClick={close}>
                    Edit
                  </Button>
                  <Button disabled={busy || !ready} onClick={() => void issue()}>
                    <Check /> Issue {name}
                  </Button>
                </div>
              </div>
            </Modal>
          )}
        </>
      )}
    </div>
  );
}

function Address({ label, details }: { label: string; details: Details }) {
  return (
    <div>
      <small>{label}</small>
      <strong>{details.name}</strong>
      <p>
        {[details.address, details.email, details.phone, details.taxId && "GSTIN " + details.taxId]
          .filter(Boolean)
          .join("\n")}
      </p>
    </div>
  );
}

function Paper({ note, invoice }: { note: Note; invoice: Invoice }) {
  const template = invoice.company.template;
  const sale = note.kind === "credit";
  return (
    <article
      className={"bl-paper bl-" + template.layout}
      style={{ "--ink": template.accent } as CSSProperties}
      data-font={template.font}
      data-spacing={template.spacing}
      data-heading={template.heading}
      data-rules={template.rules}
    >
      {template.logo && (
        <img
          src={template.logo}
          className="mb-3 max-h-16 max-w-36 object-contain"
          alt="Company logo"
        />
      )}
      <header className="bl-mast">
        <div>
          <h2>{labels[note.kind]}</h2>
          <span>
            {note.number} · {displayDate(note.date)}
          </span>
        </div>
        {note.reversed && <b className="nt-reversed">REVERSED</b>}
      </header>
      <div className="bl-address">
        <Address label="Issued by" details={invoice.company} />
        <Address label={sale ? "Customer" : "Supplier"} details={invoice.party} />
      </div>
      <div className="bl-dates">
        <div>
          <small>{sale ? "Original invoice" : "Original bill"}</small>
          {invoice.number}
        </div>
        <div>
          <small>Document date</small>
          {displayDate(invoice.date)}
        </div>
        {invoice.reference && (
          <div>
            <small>Reference</small>
            {invoice.reference}
          </div>
        )}
        {invoice.placeOfSupply && (
          <div>
            <small>Place of supply</small>
            {invoice.placeOfSupply}
          </div>
        )}
      </div>
      <ReturnLines invoice={invoice} amount={note} />
      <Totals amount={note} mode={invoice.taxMode} />
      <section>
        <small>Reason for return</small>
        <p>{note.reason}</p>
        {note.refund && (
          <p>
            {note.reversed ? "Reversed refund" : sale ? "Refund paid" : "Refund received"} /{" "}
            {money(note.refund.amount)} / {note.refund.method} / {note.refund.reference}
          </p>
        )}
      </section>
      <footer>
        {note.reversed
          ? "Reversed · No effect on the original balance"
          : sale
            ? "Sales return"
            : "Purchase return"}{" "}
        · INR
      </footer>
    </article>
  );
}

function Detail({ p, note, invoice }: { p: ScreenProps; note: Note; invoice: Invoice }) {
  const { books, busy: saving, go, save } = p;
  const busy = saving || !canPost(p.member);
  const [confirm, setConfirm] = useState(false);
  const [error, fail] = useState("");
  const locked = books.company.lockedThrough && note.date <= books.company.lockedThrough;
  const paper = <Paper note={note} invoice={invoice} />;
  function close() {
    if (busy) return;
    setConfirm(false);
    fail("");
  }
  async function reverse() {
    if (busy || locked || note.reversed) return;
    fail("");
    try {
      await save({ type: "reverseNote", id: note.id });
      setConfirm(false);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Unable to reverse the note.");
    }
  }

  return (
    <div className="ac">
      <div>
        <InlineButton tone="muted" onClick={() => go(register)}>
          <ArrowLeft size={14} /> {title}
        </InlineButton>
      </div>
      <header className="ac-row">
        <div className="ac-tools">
          <h1>{note.number}</h1>
          <Status note={note} />
        </div>
        <div className="ac-tools">
          {!note.reversed && !locked && (
            <Button variant="ghost-destructive" disabled={busy} onClick={() => setConfirm(true)}>
              <Undo2 /> Reverse note
            </Button>
          )}
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> Print / Save PDF
          </Button>
        </div>
      </header>
      <div className="nt-card ac-row">
        <div>
          <small>{invoice.kind === "sale" ? "Sales invoice" : "Purchase bill"}</small>
          <div>
            <InlineButton onClick={() => go({ page: "invoice", id: invoice.id })}>
              {invoice.number} <ArrowRight size={14} />
            </InlineButton>
          </div>
        </div>
        <div className="text-right">
          <small>{invoice.kind === "sale" ? "To receive" : "To pay"}</small>
          <div className="font-semibold tabular-nums">
            {invoice.status === "void" ? "Voided" : money(outstanding(invoice))}
          </div>
        </div>
      </div>
      {!note.reversed && locked && (
        <small>This note is in a locked period and cannot be reversed.</small>
      )}
      <div className="mx-auto w-full max-w-[870px]">{paper}</div>
      {createPortal(<div className="bl-print">{paper}</div>, document.body)}
      {confirm && !note.reversed && (
        <Modal title={"Reverse " + note.number + "?"} close={close}>
          <div className="nt-review">
            <p>
              This will add {money(note.total - (note.refund?.amount ?? 0))} back to{" "}
              {invoice.number} for {invoice.party.name} on {displayDate(note.date)}. The reversal
              cannot be undone.
            </p>
            <BalanceChange invoice={invoice} amount={note} refund={note.refund} reverse />
            {error && <p role="alert">{error}</p>}
            <div className="ac-tools justify-end">
              <Button variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void reverse()}>
                Reverse note
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function NotesPage(p: ScreenProps) {
  const { route, books } = p;
  if (route.page !== "notes") return null;
  if (route.id) {
    const note = books.notes.find((entry) => entry.id === route.id);
    const invoice = books.invoices.find((doc) => doc.id === note?.invoiceId);
    if (note && invoice) return <Detail key={note.id} p={p} note={note} invoice={invoice} />;
    return (
      <div className="ac ac-empty">
        <h2>Note unavailable</h2>
        <Button onClick={() => p.go(register)}>All notes</Button>
      </div>
    );
  }
  if (route.create || route.invoiceId) {
    const source = books.invoices.find((doc) => doc.id === route.invoiceId);
    return (
      <Editor key={draftKey(books.company.id, route.invoiceId ?? "new")} p={p} source={source} />
    );
  }
  return <Register {...p} />;
}
