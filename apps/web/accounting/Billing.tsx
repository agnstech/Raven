import { BrandingFields, Logo, PaymentBlock } from "./Branding.tsx";
import { useState, useEffect, useMemo, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Plus, Printer, Trash2, Pencil, ArrowRight, LockKeyhole } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  money,
  today,
  displayDate,
  totals,
  emptyDetails,
  type ScreenProps,
  type Invoice,
  type Details,
  type DocumentInput,
  type Template,
  type Item,
  type Route,
} from "./books.ts";
import { decimal, rateText, stockBalances, stockQuantities } from "./inventory.ts";
import "./billing.css";

type ComposeRoute = Extract<Route, { page: "compose" }>;
const list = (sale: boolean): Route => ({ page: sale ? "sales" : "purchases" });
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Could not save changes. Please try again.";
const retained = new Map<string, unknown>();
function warn(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
function useEditor<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => (retained.get(key) as T | undefined) ?? initial);
  const [dirty, mark] = useState(retained.has(key));
  function clear() {
    retained.delete(key);
    mark(false);
    if (!retained.size) window.removeEventListener("beforeunload", warn);
  }
  function change(next: T) {
    set(next);
    mark(true);
    retained.set(key, next);
    window.addEventListener("beforeunload", warn);
  }
  return {
    value,
    change,
    dirty,
    clear,
    leave: () => {
      if (dirty && !window.confirm("Discard unsaved changes?")) return false;
      clear();
      return true;
    },
  };
}
function Header({
  title,
  back,
  label,
  children,
}: {
  title: string;
  back: () => void;
  label: string;
  children?: ReactNode;
}) {
  return (
    <div className="bl-head">
      <button className="bl-link" onClick={back}>
        <ArrowLeft size={14} />
        {label}
      </button>
      <div className="bl-row">
        <h1>{title}</h1>
        <div className="bl-actions">{children}</div>
      </div>
    </div>
  );
}
function Problem({ error }: { error: string }) {
  useEffect(() => {
    if (error) document.querySelector(".bl-error")?.scrollIntoView({ block: "nearest" });
  }, [error]);
  return error ? (
    <p className="bl-error" role="alert">
      {error}
    </p>
  ) : null;
}
function Summary({
  mode,
  amount,
  paid = 0,
  voided = false,
}: {
  mode?: DocumentInput["taxMode"];
  amount: ReturnType<typeof totals> | null;
  paid?: number;
  voided?: boolean;
}) {
  return (
    <div className="bl-summary">
      <div>
        Subtotal<span>{amount ? money(amount.subtotal) : "—"}</span>
      </div>
      {mode === "local" && amount ? (
        <>
          <div>
            CGST<span>{money(Math.floor(amount.tax / 2))}</span>
          </div>
          <div>
            SGST<span>{money(amount.tax - Math.floor(amount.tax / 2))}</span>
          </div>
        </>
      ) : (
        <div>
          {mode === "interstate" ? "IGST" : "Tax"}
          <span>{amount ? money(amount.tax) : "—"}</span>
        </div>
      )}
      <div className="bl-total">
        Total<span>{amount ? money(amount.total) : "—"}</span>
      </div>
      {amount && paid > 0 && (
        <>
          <div>
            Paid<span>{money(paid)}</span>
          </div>
          <div>
            <strong>Balance due</strong>
            <strong>{money(amount.total - paid)}</strong>
          </div>
        </>
      )}
      {voided && (
        <div>
          Balance due<span>{money(0)}</span>
        </div>
      )}
    </div>
  );
}
function Address({ title, person }: { title: string; person: Details }) {
  return (
    <div>
      <small>{title}</small>
      <strong>{person.name}</strong>
      <p>
        {[person.address, person.email, person.phone, person.taxId && "GSTIN " + person.taxId]
          .filter(Boolean)
          .join("\n")}
      </p>
    </div>
  );
}
function Paper({ doc, stamp }: { doc: Invoice; stamp?: string }) {
  const t = doc.company.template,
    sale = doc.kind === "sale",
    tax = t.showTax || doc.items.some((item) => item.taxBps > 0);
  const enabled = sale && doc.status === "issued" && doc.total > doc.paid;
  return (
    <article className={"bl-paper bl-" + t.layout} style={{ "--ink": t.accent } as CSSProperties}>
      <Logo template={t} />
      <div className="bl-mast">
        <div>
          <h2>{sale ? t.title || "Invoice" : "Purchase bill"}</h2>
          <span>{doc.number || "Number assigned on issue"}</span>
        </div>
        {stamp && <b>{stamp}</b>}
      </div>
      <div className="bl-address">
        <Address title="From" person={sale ? doc.company : doc.party} />
        <Address title="Bill to" person={sale ? doc.party : doc.company} />
      </div>
      <div className="bl-dates">
        <div>
          <small>Document date</small>
          {displayDate(doc.date)}
        </div>
        <div>
          <small>Due date</small>
          {doc.dueDate ? displayDate(doc.dueDate) : "—"}
        </div>
        {doc.reference && (
          <div>
            <small>Reference</small>
            {doc.reference}
          </div>
        )}
      </div>
      {(doc.placeOfSupply || doc.shipTo) && (
        <div className="bl-dates">
          {doc.placeOfSupply && (
            <div>
              <small>Place of supply</small>
              {doc.placeOfSupply}
            </div>
          )}
          {doc.shipTo && (
            <div>
              <small>Ship to</small>
              <p>{doc.shipTo}</p>
            </div>
          )}
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Description</th>
            <th>Qty</th>
            <th>Rate</th>
            {tax && <th>Tax</th>}
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {doc.items.map((item, i) => (
            // oxlint-disable-next-line react/no-array-index-key -- The printed line order is fixed, with identical entries allowed.
            <tr key={i}>
              <td>
                {item.description}
                {item.hsn && <small>HSN/SAC {item.hsn}</small>}
              </td>
              <td>
                {item.quantity} {item.unit}
              </td>
              <td>{money(item.rate)}</td>
              {tax && <td>{item.taxBps / 100}%</td>}
              <td>{money(totals([item]).total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Summary mode={doc.taxMode} amount={doc} paid={doc.paid} voided={doc.status === "void"} />
      {doc.notes && (
        <section>
          <small>Notes</small>
          <p>{doc.notes}</p>
        </section>
      )}
      {t.terms && (
        <section>
          <small>Terms</small>
          <p>{t.terms}</p>
        </section>
      )}
      <PaymentBlock
        template={t}
        companyName={doc.company.name}
        amount={enabled ? doc.total - doc.paid : 0}
        reference={doc.number}
        paymentsEnabled={enabled}
        sample={stamp === "Sample"}
      />
      {t.footer && <footer>{t.footer}</footer>}
    </article>
  );
}
function line(item?: Item, index = 0) {
  return {
    key: String(index),
    itemId: item?.itemId ?? "",
    hsn: item?.hsn ?? "",
    unit: item?.unit ?? "",
    description: item?.description ?? "",
    quantity: String(item?.quantity ?? 1),
    rate: item ? rateText(item.rate) : "",
    tax: item?.taxBps ? String(item.taxBps / 100) : "",
  };
}
type Line = ReturnType<typeof line>;
function parse(row: Line): Item {
  return {
    ...(row.itemId ? { itemId: row.itemId } : {}),
    hsn: row.hsn,
    unit: row.unit,
    description: row.description.trim(),
    quantity: /^\d+$/.test(row.quantity) ? Number(row.quantity) : NaN,
    rate: decimal(row.rate),
    taxBps: row.tax ? decimal(row.tax) : 0,
  };
}
function calculate(items: Item[]) {
  try {
    return totals(items);
  } catch {
    return null;
  }
}
function Compose({
  p,
  r,
  d,
  cacheKey,
}: {
  p: ScreenProps;
  r: ComposeRoute;
  d: Invoice | undefined;
  cacheKey: string;
}) {
  const { books, go, busy, save } = p,
    sale = r.kind === "sale",
    role = sale ? "customer" : "supplier",
    noun = sale ? "invoice" : "purchase bill";
  const editor = useEditor(cacheKey, {
    taxMode: d?.taxMode ?? "local",
    placeOfSupply: d?.placeOfSupply ?? "",
    shipTo: d?.shipTo ?? "",
    partyId: d?.partyId ?? r.partyId ?? "",
    date: d?.date ?? today(),
    dueDate: d?.dueDate ?? d?.date ?? today(),
    reference: d?.reference ?? "",
    notes: d?.notes ?? "",
    items: d?.items.map(line) ?? [line(r.suggestion?.item)],
  });
  const f = editor.value,
    update = (patch: Partial<typeof f>) => editor.change({ ...f, ...patch });
  const [error, fail] = useState(""),
    [review, show] = useState(false);
  const parties = books.parties.filter((x) => x.role === role || x.role === "both"),
    party = parties.find((x) => x.id === f.partyId);
  const stock = useMemo(() => stockBalances(books), [books]);
  function chooseStock(index: number, itemId: string) {
    const selected = stock.get(itemId)?.item;
    update({
      items: f.items.map((row, i) => {
        if (i !== index) return row;
        if (!selected) return { ...row, itemId: "" };
        return {
          ...row,
          itemId,
          description: selected.name,
          unit: selected.unit,
          hsn: "",
          rate: rateText(selected.rate),
          tax: String(selected.taxBps / 100),
        };
      }),
    });
  }
  const convert = (row: Line) => parse(f.taxMode === "none" ? { ...row, tax: "" } : row);
  const input: DocumentInput = { ...f, kind: r.kind, items: f.items.map(convert) },
    amount = calculate(input.items);
  const changes = review && amount ? stockQuantities(input.items) : undefined;
  function validate(issue: boolean) {
    if (!party) return "Select a " + role + " or add a contact.";
    if (!f.date || !f.dueDate || f.dueDate < f.date)
      return "Enter both dates. The due date must be on or after the document date.";
    for (const [i, item] of input.items.entries()) {
      const prefix = "Line " + (i + 1) + " — ";
      if (item.itemId && stock.get(item.itemId)?.item.unit !== item.unit)
        return prefix + "select the stock item again to use its current unit.";
      if (!item.description) return prefix + "enter a description.";
      if (!Number.isSafeInteger(item.quantity) || item.quantity < 1)
        return prefix + "enter a positive whole quantity.";
      if (!Number.isSafeInteger(item.rate))
        return prefix + "enter a non-negative rate with up to two decimal places.";
      if (!Number.isSafeInteger(item.taxBps) || item.taxBps > 10000)
        return prefix + "enter tax from 0 to 100% with up to two decimal places.";
    }
    if (!amount) return "The amount is too large.";
    if (issue && !amount.total) return "Enter a positive document total.";
    return "";
  }
  async function submit(issue: boolean) {
    const reason = validate(issue);
    fail(reason);
    if (reason || busy) return;
    if (issue && !review) {
      show(true);
      document.querySelector(".bl-head")?.scrollIntoView({ block: "start" });
      return;
    }
    try {
      const next = await save({
        type: "saveInvoice",
        ...(d ? { id: d.id } : {}),
        invoice: input,
        issue,
      });
      const id = d?.id ?? next.invoices.at(-1)?.id;
      editor.clear();
      go(id ? { page: "invoice", id } : list(sale));
    } catch (e) {
      fail(message(e));
    }
  }
  const back = () => {
    if (busy) return;
    if (review) {
      show(false);
      fail("");
    } else if (editor.leave()) go(d ? { page: "invoice", id: d.id } : list(sale));
  };
  const actions = (
    <>
      {!review && (
        <Button variant="outline" disabled={busy} onClick={() => void submit(false)}>
          Save draft
        </Button>
      )}
      <Button disabled={busy} onClick={() => void submit(true)}>
        {review ? "Issue " + noun : "Review & issue"}
        <ArrowRight />
      </Button>
    </>
  );
  return (
    <>
      <Header
        title={(review ? "Review " : d ? "Edit " : "New ") + noun}
        label={review ? "Back to editing" : d ? "Draft" : sale ? "Sales" : "Purchases"}
        back={back}
      >
        {review ? <span>Confirm below after review</span> : actions}
      </Header>
      <Problem error={error} />
      {review && party && amount ? (
        <>
          <div className="bl-notice">
            <LockKeyhole size={16} />
            <div>
              Issuing posts this {noun} to the ledger and locks its details permanently. Check the
              amounts and contact before issuing.
              {changes &&
                Array.from(changes, ([id, qty]) => {
                  const balance = stock.get(id);
                  if (!balance) return null;
                  const after = balance.onHand + (sale ? -qty : qty);
                  return (
                    <p key={id} className="mt-1 tabular-nums">
                      <strong>{balance.item.sku}</strong> · {qty.toLocaleString("en-IN")}{" "}
                      {balance.item.unit} {sale ? "out" : "in"} · {after.toLocaleString("en-IN")} on
                      hand after issue
                    </p>
                  );
                })}
            </div>
          </div>
          <Paper
            doc={{
              ...input,
              ...amount,
              party,
              company: books.company,
              paid: 0,
              status: "draft",
              number: "",
              id: "",
            }}
            stamp="Review"
          />
        </>
      ) : (
        <fieldset disabled={busy} className="bl-form">
          {r.suggestion && (
            <div className="bl-notice">
              Suggested for {r.suggestion.customer}. Verify the customer, dates, rate and GST
              treatment before issuing.
            </div>
          )}
          <div className="bl-fields">
            <div>
              <div className="bl-row">
                <label htmlFor="bl-party">{sale ? "Customer" : "Supplier"}</label>
                <button
                  className="bl-link"
                  onClick={() => p.editParty(undefined, (x) => update({ partyId: x.id }), role)}
                >
                  <Plus size={13} />
                  Add contact
                </button>
              </div>
              <select
                id="bl-party"
                value={f.partyId}
                onChange={(e) => update({ partyId: e.target.value })}
              >
                <option value="">
                  {parties.length ? "Select a " + role : "No " + role + "s yet"}
                </option>
                {parties.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </div>
            <label>
              {sale ? "PO reference" : "Supplier bill number"}
              <Input
                value={f.reference}
                maxLength={200}
                placeholder="Optional"
                onChange={(e) => update({ reference: e.target.value })}
              />
            </label>
            <label>
              {sale ? "Invoice" : "Bill"} date
              <Input
                type="date"
                value={f.date}
                onChange={(e) =>
                  update({
                    date: e.target.value,
                    ...(f.date === f.dueDate ? { dueDate: e.target.value } : {}),
                  })
                }
              />
            </label>
            <label>
              Due date
              <Input
                type="date"
                min={f.date}
                value={f.dueDate}
                onChange={(e) => update({ dueDate: e.target.value })}
              />
            </label>
          </div>
          <div className="bl-supply">
            <label>
              GST treatment
              <select
                value={f.taxMode}
                onChange={(e) =>
                  update({ taxMode: e.target.value as NonNullable<DocumentInput["taxMode"]> })
                }
              >
                <option value="local">Intra-state · CGST + SGST</option>
                <option value="interstate">Inter-state · IGST</option>
                <option value="none">No GST</option>
              </select>
            </label>
            <label>
              Place of supply
              <Input
                maxLength={200}
                value={f.placeOfSupply}
                placeholder="State or territory"
                onChange={(e) => update({ placeOfSupply: e.target.value })}
              />
            </label>
            <label>
              Ship to
              <Input
                maxLength={2000}
                value={f.shipTo}
                placeholder="Optional delivery address"
                onChange={(e) => update({ shipTo: e.target.value })}
              />
            </label>
          </div>
          <div className="bl-section">
            <h2>Line items</h2>
            {f.items.map((row, i) => {
              const result = calculate([convert(row)]);
              const balance = stock.get(row.itemId);
              return (
                <div key={row.key} className="bl-line">
                  {(stock.size > 0 || row.itemId) && (
                    <div className="bl-stock">
                      <select
                        aria-label={"Line " + (i + 1) + " stock item"}
                        value={row.itemId}
                        onChange={(e) => chooseStock(i, e.target.value)}
                      >
                        <option value="">Manual line · No stock movement</option>
                        {row.itemId && !balance && (
                          <option value={row.itemId} disabled>
                            Item unavailable
                          </option>
                        )}
                        {(books.stockItems ?? []).map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.sku} · {item.name}
                          </option>
                        ))}
                      </select>
                      {balance && (
                        <small>
                          On hand · {balance.onHand.toLocaleString("en-IN")} {balance.item.unit}
                        </small>
                      )}
                    </div>
                  )}
                  {(["description", "hsn", "quantity", "unit", "rate", "tax"] as const).map(
                    (key, j) => (
                      <label key={key}>
                        <span>
                          {["Description", "HSN/SAC", "Qty", "Unit", "Rate (₹)", "GST (%)"][j]}
                        </span>
                        <Input
                          maxLength={
                            key === "description"
                              ? 1000
                              : key === "hsn"
                                ? 64
                                : key === "unit"
                                  ? 50
                                  : undefined
                          }
                          aria-label={"Line " + (i + 1) + " " + key}
                          readOnly={key === "unit" && !!row.itemId}
                          disabled={key === "tax" && f.taxMode === "none"}
                          inputMode={
                            key === "quantity"
                              ? "numeric"
                              : key === "rate" || key === "tax"
                                ? "decimal"
                                : "text"
                          }
                          placeholder={["Item or service", "Code", "1", "pcs", "0.00", "0"][j]}
                          value={key === "tax" && f.taxMode === "none" ? "" : row[key]}
                          onChange={(e) =>
                            update({
                              items: f.items.map((l, n) =>
                                n === i ? { ...l, [key]: e.target.value } : l,
                              ),
                            })
                          }
                        />
                      </label>
                    ),
                  )}
                  <div className="bl-amount">
                    <span>Amount</span>
                    <strong>{result ? money(result.total) : "—"}</strong>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={"Remove line " + (i + 1)}
                    disabled={f.items.length === 1}
                    onClick={() => update({ items: f.items.filter((_, n) => n !== i) })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              );
            })}
            <Button
              variant="outline"
              disabled={f.items.length >= 500}
              onClick={() =>
                update({
                  items: [...f.items, line(undefined, Number(f.items.at(-1)?.key ?? 0) + 1)],
                })
              }
            >
              <Plus />
              Add line
            </Button>
          </div>
          <div className="bl-bottom">
            <label>
              Notes
              <textarea
                maxLength={5000}
                rows={4}
                placeholder="Optional notes shown on the document"
                value={f.notes}
                onChange={(e) => update({ notes: e.target.value })}
              />
            </label>
            <Summary mode={f.taxMode} amount={amount} />
          </div>
        </fieldset>
      )}
      <div className="bl-foot">
        <Button variant="outline" disabled={busy} onClick={back}>
          {review ? "Edit" : "Cancel"}
        </Button>
        {actions}
      </div>
    </>
  );
}

function Detail({ p, d }: { p: ScreenProps; d: Invoice }) {
  const { books, busy, go, save, pay } = p,
    sale = d.kind === "sale",
    draft = d.status === "draft",
    open = d.status === "issued",
    balance = d.total - d.paid;
  const history = books.payments.filter((x) => x.invoiceId === d.id);
  const quantities = stockQuantities(d.items);
  const linked = (books.stockItems ?? []).filter((item) => quantities.has(item.id));
  const [error, fail] = useState("");
  const back = () => go(list(sale));
  async function reverse(id: string, amount: number) {
    if (
      !window.confirm(
        "Reverse the " +
          money(amount) +
          (sale ? " receipt" : " payment") +
          " for " +
          d.number +
          "? This corrects the books on the original date. No money moves.",
      )
    )
      return;
    fail("");
    try {
      await save({ type: "reversePayment", id });
    } catch (e) {
      fail(message(e));
    }
  }
  async function remove() {
    if (
      !window.confirm(
        draft
          ? "Delete this draft and any unsaved edits permanently?"
          : "Void " +
              d.number +
              "? This reverses its ledger entries" +
              (linked.length ? " and stock movements" : "") +
              " and cannot be undone.",
      )
    )
      return;
    try {
      await save({ type: draft ? "deleteDraft" : "voidInvoice", id: d.id });
      if (draft) {
        retained.delete(books.company.id + ":edit:" + d.id);
        if (!retained.size) window.removeEventListener("beforeunload", warn);
        back();
      }
    } catch (e) {
      fail(message(e));
    }
  }
  const doc = draft
    ? {
        ...d,
        company: books.company,
        party: books.parties.find((x) => x.id === d.partyId) ?? d.party,
      }
    : d;
  const paper = (
    <Paper
      doc={doc}
      stamp={draft ? "Draft" : !open ? "Void" : !balance ? "Paid" : d.paid ? "Part paid" : "Unpaid"}
    />
  );
  return (
    <>
      <Header
        label={sale ? "Sales" : "Purchases"}
        back={back}
        title={d.number || (sale ? "Draft invoice" : "Draft purchase bill")}
      >
        <Button variant="outline" onClick={() => window.print()}>
          <Printer />
          Print / Save PDF
        </Button>
        {draft ? (
          <Button disabled={busy} onClick={() => go({ page: "compose", kind: d.kind, id: d.id })}>
            <Pencil />
            Edit draft
          </Button>
        ) : (
          open &&
          balance > 0 && (
            <Button disabled={busy} onClick={() => pay(d)}>
              {sale ? "Record payment" : "Pay bill"}
            </Button>
          )
        )}
      </Header>
      <Problem error={error} />
      <div className="bl-detail">
        {paper}
        <aside>
          <div className="bl-box">
            <small>{sale ? "To receive" : "To pay"}</small>
            <h2>{money(open ? balance : 0)}</h2>
            <p>
              {draft
                ? "Draft · No ledger entries"
                : !open
                  ? "Voided"
                  : balance
                    ? "Due " + displayDate(d.dueDate)
                    : "Paid in full"}
            </p>
          </div>
          <div className="bl-box">
            <h3>Payment history</h3>
            {history.length ? (
              history.map((x) => (
                <div className="bl-payment" key={x.id}>
                  <div className="bl-row">
                    <span>{displayDate(x.date)}</span>
                    <strong>{money(x.amount)}</strong>
                  </div>
                  <p>
                    {x.method === "bank" ? "Bank" : "Cash"}
                    {x.reference && " · " + x.reference}
                  </p>
                  {x.reversed ? (
                    <small>Reversed</small>
                  ) : (
                    <button
                      type="button"
                      className="bl-link"
                      disabled={busy}
                      onClick={() => void reverse(x.id, x.amount)}
                    >
                      {sale ? "Reverse receipt" : "Reverse payment"}
                    </button>
                  )}
                </div>
              ))
            ) : (
              <p>No payments recorded.</p>
            )}
          </div>
          {linked.length > 0 && (
            <div className="bl-box">
              <h3>{open ? (sale ? "Stock out" : "Stock in") : "Linked items"}</h3>
              {!open && <p>No stock movement</p>}
              {linked.map((item) => (
                <div className="bl-row bl-payment" key={item.id}>
                  <button
                    className="bl-link"
                    onClick={() => go({ page: "inventory", id: item.id })}
                  >
                    {item.sku} <ArrowRight size={13} />
                  </button>
                  <strong>
                    {quantities.get(item.id)?.toLocaleString("en-IN")} {item.unit}
                  </strong>
                </div>
              ))}
            </div>
          )}
          {(draft || (open && !d.paid)) && (
            <Button
              variant="outline"
              className="bl-danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              <Trash2 />
              {draft ? "Delete draft" : sale ? "Void invoice" : "Void bill"}
            </Button>
          )}
        </aside>
      </div>
      {createPortal(<div className="bl-print">{paper}</div>, document.body)}
    </>
  );
}
function Studio({ p }: { p: ScreenProps }) {
  const {
    books: { company },
    busy,
    go,
    save,
  } = p;
  const editor = useEditor(company.id + ":template", company.template);
  const t = editor.value,
    patch = (v: Partial<Template>) => editor.change({ ...t, ...v });
  const [error, fail] = useState(""),
    [saved, done] = useState(false);
  async function persist() {
    if (!t.title.trim()) return fail("Enter a title for sales invoices.");
    fail("");
    try {
      await save({ type: "saveTemplate", template: t });
      editor.clear();
      done(true);
    } catch (e) {
      fail(message(e));
    }
  }
  const items = [
    {
      description: "Design consultation",
      quantity: 2,
      rate: 250000,
      taxBps: 0,
      unit: "hr",
      hsn: "9983",
    },
    { description: "Printed catalogues", quantity: 10, rate: 12000, taxBps: 0, unit: "pcs" },
  ];
  const preview: Invoice = {
    ...totals(items),
    items,
    kind: "sale",
    partyId: "",
    party: {
      ...emptyDetails,
      id: "",
      role: "customer",
      name: "Maple Studio",
      address: "Indiranagar, Bengaluru",
    },
    company: { ...company, template: t },
    paid: 0,
    id: "",
    number: company.prefix + "-00001",
    status: "issued",
    date: today(),
    dueDate: today(),
    notes: "",
    reference: "",
    taxMode: "none",
  };
  const button = (
    <Button disabled={busy || !editor.dirty} onClick={() => void persist()}>
      Save template
    </Button>
  );
  return (
    <>
      <Header
        title="Invoice template"
        label="Settings"
        back={() => {
          if (!busy && editor.leave()) go({ page: "settings" });
        }}
      >
        {saved && !editor.dirty && <span role="status">Template saved</span>}
        {button}
      </Header>
      <Problem error={error} />
      <div className="bl-studio">
        <fieldset disabled={busy}>
          <p>
            Applies to drafts and future documents for <strong>{company.name}</strong>. Issued
            documents keep their original design.
          </p>
          <div>
            Layout
            <div className="bl-options">
              {(["modern", "classic", "minimal"] as const).map((layout) => (
                <button
                  key={layout}
                  aria-pressed={t.layout === layout}
                  onClick={() => patch({ layout })}
                >
                  {layout}
                </button>
              ))}
            </div>
          </div>
          <label>
            Accent colour
            <div className="bl-color">
              <input
                type="color"
                value={t.accent}
                onChange={(e) => patch({ accent: e.target.value })}
              />
              {t.accent.toUpperCase()}
            </div>
          </label>
          <label>
            Sales invoice title
            <Input
              maxLength={120}
              value={t.title}
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <label className="bl-check">
            <input
              type="checkbox"
              checked={t.showTax}
              onChange={(e) => patch({ showTax: e.target.checked })}
            />
            Show tax column even when zero
          </label>
          <BrandingFields value={t} onChange={editor.change} />
          <label>
            Terms
            <textarea
              rows={3}
              maxLength={4000}
              value={t.terms}
              onChange={(e) => patch({ terms: e.target.value })}
            />
          </label>
          <label>
            Footer
            <textarea
              rows={2}
              maxLength={2000}
              value={t.footer}
              onChange={(e) => patch({ footer: e.target.value })}
            />
          </label>
          {button}
        </fieldset>
        <div className="bl-preview">
          <small>Live preview · Sample data</small>
          <Paper doc={preview} stamp="Sample" />
        </div>
      </div>
    </>
  );
}
export function Billing(p: ScreenProps) {
  const r = p.route;
  if (r.page !== "compose" && r.page !== "invoice" && r.page !== "template") return null;
  const id = "id" in r ? r.id : undefined,
    d = p.books.invoices.find((x) => x.id === id);
  const key =
    p.books.company.id +
    ":" +
    (r.page === "compose"
      ? id
        ? "edit:" + id
        : "new:" + r.kind + ":" + (r.partyId ?? "") + ":" + JSON.stringify(r.suggestion ?? null)
      : r.page + ":" + id);
  return (
    <div key={key} className="bl-root">
      {r.page === "template" ? (
        <Studio p={p} />
      ) : r.page === "invoice" && d ? (
        <Detail p={p} d={d} />
      ) : r.page === "compose" && (!id || (d?.status === "draft" && d.kind === r.kind)) ? (
        <Compose p={p} r={r} d={d} cacheKey={key} />
      ) : (
        <Header
          title={d ? "Only drafts can be edited" : "Document unavailable"}
          label={d ? "View document" : "Back to books"}
          back={() => p.go(d ? { page: "invoice", id: d.id } : { page: "home" })}
        />
      )}
    </div>
  );
}
