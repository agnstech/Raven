import { FulfillmentPanel } from "./FulfillmentPanel";
import { PaymentDays } from "./PaymentDays";
import { canPost } from "./members";
import { useLineEntry } from "./useLineEntry";
import { DateField } from "./DateField";
import { useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  FileText,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  displayDate,
  money,
  today,
  totals,
  type Details,
  type Item,
  type ScreenProps,
} from "./books.ts";
import { ControlSelect } from "./ControlSelect";
import { UnfinishedDocuments, useConfirmation } from "./Common";
import { createDraftStore } from "./draftStore";
import { decimal, rateText } from "./inventory.ts";
import {
  paymentDueDate,
  quotationStatus,
  type Quotation,
  type QuotationCommand,
  type QuotationInput,
} from "./quotations.ts";
import "./accounts.css";
import "./quotations.css";

const list = { page: "quotations" } as const;
const labels = {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
  converted: "Converted",
};
function Badge({ quote }: { quote: Quotation }) {
  const status = quotationStatus(quote);
  return (
    <span className={"ac-tag qt-" + status}>{quote.salesOrder?.number ?? labels[status]}</span>
  );
}

function Register({ books, go, member }: ScreenProps) {
  const [query, search] = useState("");
  const [filter, select] = useState("");
  const term = query.trim().toLowerCase();
  const matchingItem = (record: Quotation) =>
    term
      ? record.items.find((line) => line.description.toLowerCase().includes(term))?.description
      : undefined;
  const matches = books.quotations
    .filter(
      (q) =>
        (!filter || quotationStatus(q) === filter) &&
        (!term ||
          [
            q.number,
            q.party.name,
            q.reference,
            q.salesOrder?.number ?? "",
            ...(q.fulfillments ?? []).map((m) => m.number),
          ].some((text) => text.toLowerCase().includes(term)) ||
          !!matchingItem(q)),
    )
    .reverse();
  return (
    <div className="ac">
      <header className="ac-row">
        <h1>Quotations and sales orders</h1>
        <Button disabled={!canPost(member)} onClick={() => go({ ...list, create: true })}>
          <Plus /> New quotation
        </Button>
      </header>
      <UnfinishedDocuments entries={pending.unfinished(books.company.id, "quotation")} go={go} />
      {books.quotations.length > 0 && (
        <div className="ac-row">
          <label className="ac-search">
            <Search size={15} />
            <input
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Number, customer, reference or item"
              aria-label="Search quotations"
            />
          </label>
          <ControlSelect
            aria-label="Filter by status"
            value={filter}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">All statuses</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </ControlSelect>
        </div>
      )}
      {(term || filter) && matches.length > 0 && (
        <div className="ac-tools">
          <small role="status">
            {matches.length} of {books.quotations.length} quotations
          </small>
          <InlineButton
            onClick={() => {
              search("");
              select("");
            }}
          >
            Clear filters
          </InlineButton>
        </div>
      )}
      {matches.length ? (
        <div
          role="region"
          aria-label="Quotation register"
          tabIndex={0}
          className="ac-grid qt-register"
        >
          <table>
            <thead>
              <tr>
                <th>Quotation</th>
                <th>Customer</th>
                <th>Valid until</th>
                <th>Status</th>
                <th className="ac-num">Total</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((q) => {
                const item = matchingItem(q);
                return (
                  <tr key={q.id}>
                    <td>
                      <InlineButton onClick={() => go({ ...list, id: q.id })}>
                        {q.number}
                      </InlineButton>
                      <small className="block">{displayDate(q.date)}</small>
                    </td>
                    <td>
                      <button
                        className="text-left font-medium hover:underline"
                        onClick={() => go({ ...list, id: q.id })}
                      >
                        {q.party.name}
                      </button>
                      {q.reference && <small className="block">{q.reference}</small>}
                      {item && <small className="qt-match">Item · {item}</small>}
                    </td>
                    <td>{displayDate(q.validUntil)}</td>
                    <td>
                      <Badge quote={q} />
                    </td>
                    <td className="ac-num">{money(q.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ac-empty">
          <FileText />
          {books.quotations.length ? (
            <>
              <h2>No matching quotations</h2>
              <InlineButton
                onClick={() => {
                  search("");
                  select("");
                }}
              >
                Clear filters
              </InlineButton>
            </>
          ) : (
            <>
              <h2>Quote a price to a customer</h2>
              <p>
                Set the terms and validity, share a PDF and turn an accepted quotation into a sales
                draft.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function calculate(items: Item[]) {
  try {
    return totals(items);
  } catch {
    return null;
  }
}

function Summary({
  amount,
  mode,
}: {
  amount: ReturnType<typeof totals> | null;
  mode: Quotation["taxMode"];
}) {
  const half = amount ? Math.floor(amount.tax / 2) : 0;
  return (
    <dl className="qt-summary">
      <div>
        <dt>Subtotal</dt>
        <dd>{amount ? money(amount.subtotal) : "—"}</dd>
      </div>
      {mode === "local" && (
        <>
          <div>
            <dt>CGST</dt>
            <dd>{amount ? money(half) : "—"}</dd>
          </div>
          <div>
            <dt>SGST</dt>
            <dd>{amount ? money(amount.tax - half) : "—"}</dd>
          </div>
        </>
      )}
      {mode === "interstate" && (
        <div>
          <dt>IGST</dt>
          <dd>{amount ? money(amount.tax) : "—"}</dd>
        </div>
      )}
      <div>
        <dt>Total</dt>
        <dd>{amount ? money(amount.total) : "—"}</dd>
      </div>
    </dl>
  );
}

function line(key: number, item?: Item) {
  return {
    key,
    itemId: item?.itemId ?? "",
    description: item?.description ?? "",
    hsn: item?.hsn ?? "",
    unit: item?.unit ?? "",
    quantity: String(item?.quantity ?? 1),
    rate: item ? rateText(item.rate) : "",
    gst: item ? String(item.taxBps / 100) : "",
  };
}
type Line = ReturnType<typeof line>;

function parse(row: Line, mode: Quotation["taxMode"]): Item {
  return {
    ...(row.itemId && { itemId: row.itemId }),
    description: row.description,
    hsn: row.hsn,
    unit: row.unit,
    quantity: /^\d+$/.test(row.quantity) ? Number(row.quantity) : NaN,
    rate: decimal(row.rate),
    taxBps: mode === "none" || !row.gst ? 0 : decimal(row.gst),
  };
}

function defaultExpiry(date: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return "";
  return paymentDueDate(date, 30);
}

function initialForm(books: ScreenProps["books"], source?: Quotation) {
  const edit = source?.status === "draft" ? source : undefined;
  return {
    partyId: source?.partyId ?? "",
    date: edit?.date ?? today(),
    validUntil: edit?.validUntil ?? defaultExpiry(today()),
    reference: source?.reference ?? "",
    notes: source?.notes ?? "",
    paymentDays: source
      ? (source.paymentDays?.toString() ?? "")
      : (books.company.salesPaymentDays?.toString() ?? ""),
    terms: source?.terms ?? books.company.template.terms,
    placeOfSupply: source?.placeOfSupply ?? "",
    shipTo: source?.shipTo ?? "",
    taxMode: source?.taxMode ?? "local",
    rows: source?.items.map((item, index) => line(index, item)) ?? [line(0)],
  };
}

const pending = createDraftStore<ReturnType<typeof initialForm>>("quotations");
function editorKey(books: ScreenProps["books"], source?: Quotation) {
  return (
    books.company.id +
    (source ? (source.status === "draft" ? ":edit:" : ":copy:") + source.id : ":new")
  );
}

function Editor({ p, source }: { p: ScreenProps; source: Quotation | undefined }) {
  const { request, dialog } = useConfirmation();
  const { books, go, save, busy, editParty } = p;
  const edit = source?.status === "draft" ? source : undefined;
  const route = p.route.page === "quotations" ? p.route : undefined;
  const suggestion = source ? undefined : route?.suggestion;
  const key = editorKey(books, source) + (suggestion ? JSON.stringify(suggestion) : "");
  const [form, setForm] = useState(
    () =>
      pending.get(key) ?? {
        ...initialForm(books, source),
        ...(suggestion ? { partyId: route?.partyId ?? "", rows: [line(0, suggestion.item)] } : {}),
      },
  );
  const [error, fail] = useState("");
  const customers = books.parties.filter((person) => person.role !== "supplier");
  const items = form.rows.map((row) => parse(row, form.taxMode));
  const entry = useLineEntry(form.rows.length, () =>
    update({ rows: [...form.rows, line(form.rows.at(-1)!.key + 1)] }),
  );
  const amount = calculate(items);
  function update(change: Partial<typeof form>) {
    const next = { ...form, ...change };
    setForm(next);
    pending.set(
      key,
      next,
      route && {
        companyId: books.company.id,
        route,
        label:
          [
            customers.find((x) => x.id === next.partyId)?.name ?? suggestion?.customer,
            next.rows[0]?.description,
          ]
            .filter(Boolean)
            .join(" · ") || "Quotation",
      },
      edit && { collection: "quotations", record: edit },
    );
    fail("");
  }
  function changeLine(key: number, change: Partial<Line>) {
    update({ rows: form.rows.map((row) => (row.key === key ? { ...row, ...change } : row)) });
  }
  function stock(key: number, itemId: string) {
    const selected = books.stockItems.find((item) => item.id === itemId);
    changeLine(
      key,
      selected
        ? {
            itemId,
            description: selected.name,
            unit: selected.unit,
            rate: rateText(selected.rate),
            gst: String(selected.taxBps / 100),
            hsn: selected.hsn ?? "",
          }
        : { itemId: "" },
    );
  }
  function back() {
    const leave = () => go(source ? { ...list, id: source.id } : list);
    if (!pending.has(key)) return leave();
    request({
      title: "Discard quotation changes?",
      description: edit
        ? "You’ll lose your unsaved edits. The saved draft will stay unchanged."
        : "You’ll lose this unsaved quotation.",
      action: "Discard changes",
      destructive: true,
      onConfirm: () => {
        pending.delete(key);
        leave();
      },
    });
  }
  async function submit() {
    if (busy) return;
    if (!customers.some((customer) => customer.id === form.partyId))
      return fail("Choose a customer.");
    if (!form.date || !form.validUntil || form.validUntil < form.date)
      return fail("Enter a quotation date and a validity end date on or after it.");
    const invalid = items.findIndex((item) => !item.description.trim() || !calculate([item]));
    if (invalid >= 0)
      return fail(
        "Check line " +
          (invalid + 1) +
          ". Enter a description, whole quantity, rate and valid GST percentage.",
      );
    if (!amount?.total)
      return fail("Check the quotation total. It must be positive and within range.");
    const { rows: _, paymentDays, ...details } = form;
    if (paymentDays && (!/^\d+$/.test(paymentDays) || Number(paymentDays) > 3650))
      return fail("Enter a payment period of 0 to 3650 whole days, or leave it blank.");
    const quotation: QuotationInput = {
      ...details,
      items,
      ...(paymentDays && { paymentDays: Number(paymentDays) }),
    };
    try {
      const next = await save({ type: "saveQuotation", ...(edit && { id: edit.id }), quotation });
      pending.delete(key);
      const id = edit?.id ?? next.quotations.at(-1)!.id;
      go({ ...list, id });
    } catch (err) {
      fail(err instanceof Error ? err.message : "Unable to save the quotation.");
    }
  }
  return (
    <div className="ac">
      {dialog}
      <InlineButton tone="muted" onClick={back}>
        <ArrowLeft size={14} /> {source?.number ?? "Quotations"}
      </InlineButton>
      <div className="ac-row">
        <h1>{edit ? "Edit " + edit.number : "New quotation"}</h1>
        {suggestion && (
          <p className="text-sm text-muted-foreground">
            Suggested for {suggestion.customer}. Check the customer, item and taxes before saving.
          </p>
        )}
        <Button disabled={busy} onClick={() => void submit()}>
          Save and review <ArrowRight />
        </Button>
      </div>
      {error && <p className="text-destructive">{error}</p>}
      <p className="text-sm text-muted-foreground">
        Choose a customer, set the validity dates and add items. Save a draft to review before
        marking it sent.
      </p>
      <fieldset disabled={busy} className="qt-editor">
        <div className="qt-fields">
          <div className="grid min-w-0 gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="qt-customer">Customer</label>
              <InlineButton
                onClick={() =>
                  editParty(undefined, (party) => update({ partyId: party.id }), "customer")
                }
              >
                <Plus size={13} /> Add customer
              </InlineButton>
            </div>
            <ControlSelect
              id="qt-customer"
              aria-label="Customer"
              value={form.partyId}
              onChange={(e) => update({ partyId: e.target.value })}
            >
              <option value="">Choose a customer</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </ControlSelect>
          </div>
          <label>
            Quotation date
            <DateField
              required
              nativeInput
              size="lg"
              type="date"
              value={form.date}
              onChange={(e) => {
                const date = e.target.value;
                update({
                  date,
                  ...((form.validUntil === defaultExpiry(form.date) || !form.validUntil) && {
                    validUntil: defaultExpiry(date),
                  }),
                });
              }}
            />
          </label>
          <label>
            Valid until
            <DateField
              required
              nativeInput
              size="lg"
              type="date"
              min={form.date}
              value={form.validUntil}
              onChange={(e) => update({ validUntil: e.target.value })}
            />
          </label>
          <label>
            Tax treatment
            <ControlSelect
              aria-label="Tax treatment"
              value={form.taxMode}
              onChange={(e) => update({ taxMode: e.target.value as Quotation["taxMode"] })}
            >
              <option value="local">Local · CGST + SGST</option>
              <option value="interstate">Interstate · IGST</option>
              <option value="none">No tax</option>
            </ControlSelect>
          </label>
          <label>
            Place of supply
            <Input
              size="lg"
              maxLength={200}
              value={form.placeOfSupply}
              onChange={(e) => update({ placeOfSupply: e.target.value })}
            />
          </label>
          <label>
            Reference
            <Input
              size="lg"
              maxLength={200}
              value={form.reference}
              onChange={(e) => update({ reference: e.target.value })}
            />
          </label>
        </div>
        <div {...entry.container} className="qt-lines">
          <header className="ac-row">
            <h2>Items</h2>
            <small>Rates exclude tax · INR</small>
          </header>
          {form.rows.map((row, i) => {
            const value = calculate([items[i]!]);
            return (
              <div
                className="qt-line"
                key={row.key}
                data-invalid={error && (!row.description.trim() || !value) ? true : undefined}
              >
                <div className="qt-item">
                  {books.stockItems.length > 0 && (
                    <ControlSelect
                      aria-label={"Stock item " + (i + 1)}
                      value={row.itemId}
                      onChange={(e) => stock(row.key, e.target.value)}
                    >
                      <option value="">Custom item or service</option>
                      {books.stockItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.sku} · {item.name}
                        </option>
                      ))}
                    </ControlSelect>
                  )}
                  <Input
                    aria-label={"Description " + (i + 1)}
                    data-line-description
                    placeholder="Description"
                    maxLength={1000}
                    value={row.description}
                    onChange={(e) => changeLine(row.key, { description: e.target.value })}
                  />
                </div>
                <label>
                  HSN/SAC
                  <Input
                    maxLength={64}
                    value={row.hsn}
                    onChange={(e) => changeLine(row.key, { hsn: e.target.value })}
                  />
                </label>
                <label>
                  Unit
                  <Input
                    readOnly={!!row.itemId}
                    maxLength={50}
                    value={row.unit}
                    onChange={(e) => changeLine(row.key, { unit: e.target.value })}
                  />
                </label>
                <label>
                  Qty
                  <Input
                    inputMode="numeric"
                    value={row.quantity}
                    onChange={(e) => changeLine(row.key, { quantity: e.target.value })}
                  />
                </label>
                <label>
                  Rate (₹)
                  <Input
                    inputMode="decimal"
                    placeholder="0.00"
                    value={row.rate}
                    onChange={(e) => changeLine(row.key, { rate: e.target.value })}
                  />
                </label>
                <label>
                  GST %
                  <Input
                    inputMode="decimal"
                    placeholder="0"
                    disabled={form.taxMode === "none"}
                    value={form.taxMode === "none" ? "0" : row.gst}
                    onChange={(e) => changeLine(row.key, { gst: e.target.value })}
                  />
                </label>
                <div className="qt-value">
                  <span>Amount</span>
                  <strong>{value ? money(value.total) : "—"}</strong>
                </div>
                <Button
                  variant="ghost-destructive"
                  size="icon"
                  aria-label={"Remove line " + (i + 1)}
                  disabled={form.rows.length === 1}
                  onClick={() => update({ rows: form.rows.filter((r) => r.key !== row.key) })}
                >
                  <Trash2 />
                </Button>
              </div>
            );
          })}
          <div>
            <Button variant="outline" {...entry.button}>
              <Plus /> Add line <kbd className="text-xs text-muted-foreground">Ctrl Enter</kbd>
            </Button>
          </div>
        </div>
        <div className="qt-bottom">
          <div className="grid gap-3">
            <label>
              Ship to
              <textarea
                rows={2}
                maxLength={2000}
                value={form.shipTo}
                onChange={(e) => update({ shipTo: e.target.value })}
              />
            </label>
            <label>
              Customer notes
              <textarea
                rows={2}
                maxLength={5000}
                value={form.notes}
                onChange={(e) => update({ notes: e.target.value })}
              />
            </label>
            <div>
              <label>
                Payment due after invoice (days)
                <Input
                  inputMode="numeric"
                  value={form.paymentDays}
                  maxLength={4}
                  placeholder="Set when invoicing"
                  onChange={(e) => update({ paymentDays: e.target.value })}
                />
              </label>
              <PaymentDays onPick={(days) => update({ paymentDays: String(days) })} />
            </div>
            <label>
              Terms and conditions
              <textarea
                rows={2}
                maxLength={4000}
                value={form.terms}
                onChange={(e) => update({ terms: e.target.value })}
              />
            </label>
          </div>
          <Summary amount={amount} mode={form.taxMode} />
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="ac-row">
          <small>Drafts do not affect stock or balances.</small>
          <div className="ac-tools">
            <Button variant="outline" onClick={back}>
              Cancel
            </Button>
            <Button onClick={() => void submit()}>
              Save and review <ArrowRight />
            </Button>
          </div>
        </div>
      </fieldset>
    </div>
  );
}

function Address({ label, person }: { label: string; person: Details }) {
  return (
    <div>
      <small>{label}</small>
      <strong>{person.name}</strong>
      <p>
        {[person.address, person.email, person.phone, person.taxId && "GSTIN " + person.taxId]
          .filter(Boolean)
          .join("\n")}
      </p>
    </div>
  );
}

function Sheet({ q, books }: { q: Quotation; books: ScreenProps["books"] }) {
  const template = q.company.template;
  const logo = template.logo?.startsWith("logo-") ? books.logos?.[template.logo] : template.logo;
  return (
    <article className="qt-sheet" style={{ "--accent": template.accent } as CSSProperties}>
      <header>
        <div>
          {logo && <img src={logo} alt={q.company.name} />}
          <h2>Quotation</h2>
          <b>{q.number}</b>
        </div>
        <dl>
          <dt>Quotation date</dt>
          <dd>{displayDate(q.date)}</dd>
          <dt>Valid until</dt>
          <dd>{displayDate(q.validUntil)}</dd>
          {q.paymentDays !== undefined && (
            <>
              <dt>Payment due</dt>
              <dd>
                {q.paymentDays
                  ? q.paymentDays + (q.paymentDays === 1 ? " day" : " days") + " from invoice"
                  : "On invoice date"}
              </dd>
            </>
          )}
        </dl>
      </header>
      <div className="qt-address">
        <Address label="From" person={q.company} />
        <Address label="Prepared for" person={q.party} />
      </div>
      {(q.shipTo || q.placeOfSupply || q.reference) && (
        <div className="qt-address">
          {q.reference && (
            <div>
              <small>Reference</small>
              {q.reference}
            </div>
          )}
          {q.placeOfSupply && (
            <div>
              <small>Place of supply</small>
              {q.placeOfSupply}
            </div>
          )}
          {q.shipTo && (
            <div>
              <small>Ship to</small>
              <p>{q.shipTo}</p>
            </div>
          )}
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Item or service</th>
            <th>Qty</th>
            <th>Rate</th>
            {q.taxMode !== "none" && <th>GST</th>}
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {q.items.map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- Read-only document lines can be identical.
            <tr key={index}>
              <td>
                {item.description}
                {item.hsn && <small>HSN/SAC {item.hsn}</small>}
              </td>
              <td>
                {item.quantity} {item.unit}
              </td>
              <td>{money(item.rate)}</td>
              {q.taxMode !== "none" && <td>{item.taxBps / 100}%</td>}
              <td>{money(totals([item]).total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Summary amount={q} mode={q.taxMode} />
      {q.notes && (
        <section>
          <small>Notes</small>
          <p>{q.notes}</p>
        </section>
      )}
      {q.terms && (
        <section>
          <small>Terms and conditions</small>
          <p>{q.terms}</p>
        </section>
      )}
      <footer>Prices in INR · Valid through {displayDate(q.validUntil)}</footer>
    </article>
  );
}

function Review({ p, q }: { p: ScreenProps; q: Quotation }) {
  const { request, dialog } = useConfirmation();
  const { go, save, books, busy: saving } = p;
  const busy = saving || !canPost(p.member);
  const [error, fail] = useState("");
  const { id } = q;
  const status = quotationStatus(q);
  const linked = books.invoices.find((i) => i.id === q.invoiceId);
  const future = q.date > today();
  const sheet = <Sheet q={q} books={books} />;
  const unfinished = q.status === "draft" && pending.has(editorKey(books, q));
  async function perform(command: QuotationCommand | { type: "startSalesOrder"; id: string }) {
    fail("");
    try {
      const next = await save(command);
      if (command.type === "deleteQuotation") {
        pending.delete(editorKey(books, q));
        go(list);
      }
      if (command.type === "convertQuotation") {
        const invoiceId = next.quotations.find((quote) => quote.id === id)?.invoiceId;
        if (invoiceId) go({ page: "invoice", id: invoiceId });
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : "Unable to update the quotation.");
    }
  }
  function record(value: "sent" | "accepted" | "declined") {
    const updateStatus = () => perform({ type: "setQuotationStatus", id, status: value });
    if (value === "sent") return void updateStatus();
    request({
      title: `Mark quotation as ${value}?`,
      description: (
        <>
          This records that <bdi>{q.party.name}</bdi> {value} quotation {q.number}.
        </>
      ),
      action: "Mark as " + value,
      onConfirm: updateStatus,
    });
  }
  return (
    <div className="ac">
      {dialog}
      <InlineButton tone="muted" onClick={() => go(list)}>
        <ArrowLeft size={14} /> Quotations
      </InlineButton>
      <header className="ac-row">
        <div className="ac-tools">
          <h1>{q.number}</h1>
          <Badge quote={q} />
        </div>
        <div className="ac-tools">
          {q.status === "draft" && (
            <Button
              variant="ghost-destructive"
              size="icon"
              aria-label="Delete quotation"
              disabled={busy}
              onClick={() => {
                request({
                  title: `Delete quotation ${q.number}?`,
                  description: "This permanently deletes the draft and any unsaved edits.",
                  action: "Delete quotation",
                  destructive: true,
                  onConfirm: () => perform({ type: "deleteQuotation", id }),
                });
              }}
            >
              <Trash2 />
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => go({ ...list, id, create: true, copy: q.status !== "draft" })}
          >
            {q.status === "draft" ? (
              <>
                <Pencil /> Edit
              </>
            ) : (
              <>
                <Copy /> Copy to new
              </>
            )}
          </Button>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> Print / Save PDF
          </Button>
        </div>
      </header>
      <div className="qt-action ac-row">
        {unfinished ? (
          <p>
            Showing the saved draft. Open Edit to finish or discard your unsaved changes before
            marking it as sent.
          </p>
        ) : future ? (
          <p>Mark as sent from {displayDate(q.date)}.</p>
        ) : status === "draft" ? (
          <>
            <p>Share the PDF yourself, then record it as sent.</p>
            <Button disabled={busy} onClick={() => record("sent")}>
              <Check /> Mark as sent
            </Button>
          </>
        ) : status === "sent" ? (
          <>
            <p>Record the customer’s response.</p>
            <div className="ac-tools">
              <Button variant="outline" disabled={busy} onClick={() => record("declined")}>
                <X /> Mark declined
              </Button>
              <Button disabled={busy} onClick={() => record("accepted")}>
                <Check /> Mark accepted
              </Button>
            </div>
          </>
        ) : q.salesOrder ? (
          <p>Use the sales order below to record deliveries and invoice delivered quantities.</p>
        ) : status === "accepted" ? (
          <>
            <p>Review the sales draft before issuing it. Stock and balances change on issue.</p>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void perform({ type: "startSalesOrder", id })}
            >
              Create sales order
            </Button>
            <Button disabled={busy} onClick={() => void perform({ type: "convertQuotation", id })}>
              Convert to invoice <ArrowRight />
            </Button>
          </>
        ) : linked ? (
          <>
            <p>
              {linked.status === "draft"
                ? "Sales draft ready for review"
                : linked.status === "void"
                  ? "Invoice voided"
                  : "Invoice issued"}
            </p>
            <Button onClick={() => go({ page: "invoice", id: linked.id })}>
              {linked.number || "Open sales draft"} <ArrowRight />
            </Button>
          </>
        ) : (
          <p>
            {status === "expired"
              ? "Validity ended on " + displayDate(q.validUntil) + "."
              : "The customer declined this quotation."}{" "}
            {q.status === "draft"
              ? "Edit the dates to continue."
              : "Copy it to prepare a revised offer."}
          </p>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {q.salesOrder && <FulfillmentPanel key={id} p={p} order={q} />}
      {sheet}
      {createPortal(<div className="qt-print">{sheet}</div>, document.body)}
    </div>
  );
}

export function QuotationsPage(p: ScreenProps) {
  const { route } = p;
  if (route.page !== "quotations") return null;
  const quote = p.books.quotations.find((q) => q.id === route.id);
  if (route.id && !quote)
    return (
      <div className="ac ac-empty">
        <h2>Quotation unavailable</h2>
        <Button onClick={() => p.go(list)}>All quotations</Button>
      </div>
    );
  if (route.create && (!quote || quote.status === "draft" || route.copy))
    return <Editor p={p} source={quote} />;
  if (quote) return <Review p={p} q={quote} />;
  return <Register {...p} />;
}
