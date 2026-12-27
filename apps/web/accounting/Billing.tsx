import { skuIndex as indexSkus } from "./inventoryBarcode";
import { formatPaise } from "./financialStatements";
import { customerRate, scanStock, stockLine } from "./billingPricing";
import { PaymentDays } from "./PaymentDays";
import { RecurringSales } from "./RecurringSales";
import { useLineEntry } from "./useLineEntry";
import {
  line,
  lineError,
  normalizePastedNumber,
  parseLine,
  pasteLines,
  type Line,
} from "./billingLines";
import { DateField } from "./DateField";
import { BrandingFields, Logo, PaymentBlock } from "./Branding.tsx";
import {
  useState,
  useEffect,
  useMemo,
  useRef,
  type ClipboardEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  LockKeyhole,
  Pencil,
  Plus,
  Printer,
  Trash2,
  TriangleAlert,
  Truck,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { appliedAdvance, availableAdvance } from "./advances.ts";
import {
  money,
  today,
  displayDate,
  totals,
  emptyDetails,
  type ScreenProps,
  type Invoice,
  type Party,
  type Details,
  type DocumentInput,
  type Template,
  type Item,
  type Route,
} from "./books.ts";
import { inspectGstin, gstStateCode } from "./gstin.ts";
import { billingHistory } from "./billingHistory.ts";
import { rateText, stockBalances, stockQuantities } from "./inventory.ts";
import { paymentDueDate, quotationStatus } from "./quotations.ts";
import { ControlSelect } from "./ControlSelect";
import { Modal, useConfirmation } from "./Common";
import { billingDrafts as retained } from "./draftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import "./billing.css";

type ComposeRoute = Extract<Route, { page: "compose" }>;
const list = (sale: boolean): Route => ({ page: sale ? "sales" : "purchases" });
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Could not save changes. Please try again.";
function useEditor<T>(key: string, initial: T, source?: Parameters<typeof retained.set>[3]) {
  const { request, dialog } = useConfirmation();
  const [value, set] = useState<T>(() => (retained.get(key) as T | undefined) ?? initial);
  const [dirty, mark] = useState(retained.has(key));
  function clear() {
    retained.delete(key);
    mark(false);
  }
  function change(next: T, resume?: Parameters<typeof retained.set>[2]) {
    set(next);
    mark(true);
    retained.set(key, next, resume, source);
  }
  return {
    value,
    change,
    dirty,
    clear,
    restore(next: T) {
      set(next);
      clear();
    },
    dialog,
    leave: (next: () => void) => {
      if (!dirty) return next();
      request({
        title: "Discard unsaved changes?",
        description: "You’ll lose the changes you made since your last save.",
        action: "Discard changes",
        destructive: true,
        onConfirm: () => {
          clear();
          next();
        },
      });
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
  advanceApplied = 0,
  credited = 0,
  voided = false,
}: {
  mode?: DocumentInput["taxMode"];
  amount: ReturnType<typeof totals> | null;
  paid?: number;
  advanceApplied?: number;
  credited?: number;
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
      {amount && paid + credited > 0 && (
        <>
          {paid > 0 && (
            <div>
              Direct payments<span>{money(paid - advanceApplied)}</span>
            </div>
          )}
          {advanceApplied > 0 && (
            <div>
              Advance applied<span>{money(advanceApplied)}</span>
            </div>
          )}
          {credited > 0 && (
            <div>
              Returns<span>{money(credited)}</span>
            </div>
          )}
          <div>
            <strong>Balance due</strong>
            <strong>{money(amount.total - paid - credited)}</strong>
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
function Paper({
  doc,
  advanceApplied = 0,
  stamp,
  preview = false,
}: {
  doc: Invoice;
  advanceApplied?: number;
  stamp?: string;
  preview?: boolean;
}) {
  const t = doc.company.template,
    terms = doc.quotationTerms ?? t.terms,
    sale = doc.kind === "sale",
    tax = t.showTax || doc.items.some((item) => item.taxBps > 0);
  const enabled = sale && doc.status === "issued" && doc.total > doc.paid + (doc.credited ?? 0);
  return (
    <article
      className={"bl-paper bl-" + t.layout}
      style={{ "--ink": t.accent } as CSSProperties}
      data-font={t.font}
      data-spacing={t.spacing}
      data-heading={t.heading}
      data-rules={t.rules}
    >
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
      <Summary
        mode={doc.taxMode}
        amount={doc}
        paid={doc.paid}
        advanceApplied={advanceApplied}
        credited={doc.credited ?? 0}
        voided={doc.status === "void"}
      />
      {doc.notes && (
        <section>
          <small>Notes</small>
          <p>{doc.notes}</p>
        </section>
      )}
      {terms && (
        <section>
          <small>Terms</small>
          <p>{terms}</p>
        </section>
      )}
      <PaymentBlock
        template={t}
        companyName={doc.company.name}
        amount={enabled ? doc.total - doc.paid - (doc.credited ?? 0) : 0}
        reference={doc.number}
        paymentsEnabled={enabled}
        sample={preview}
      />
      {t.footer && <footer>{t.footer}</footer>}
    </article>
  );
}
function calculate(items: Item[]) {
  try {
    return totals(items);
  } catch {
    return null;
  }
}
function linkedOrder(books: ScreenProps["books"], d?: Invoice) {
  return d?.purchaseOrderId
    ? books.orders.find((order) => order.id === d.purchaseOrderId)
    : undefined;
}

function GstReview({
  company,
  party,
  input,
}: {
  company: Details;
  party: Details;
  input: DocumentInput;
}) {
  const sale = input.kind === "sale";
  const companyGstin = inspectGstin(company.taxId);
  const partyGstin = inspectGstin(party.taxId);
  const supplier = sale ? companyGstin : partyGstin;
  const place = gstStateCode(input.placeOfSupply ?? "");
  const { taxMode } = input;
  const warnings: string[] = [];
  if (companyGstin.kind === "invalid") warnings.push(`Company GSTIN. ${companyGstin.message}`);
  if (partyGstin.kind === "invalid")
    warnings.push(`${sale ? "Customer" : "Supplier"} GSTIN. ${partyGstin.message}`);
  if (
    supplier.kind === "standard" &&
    place &&
    (taxMode === "local" || taxMode === "interstate") &&
    (supplier.stateCode === place) !== (taxMode === "local")
  ) {
    const treatment = taxMode === "local" ? "intra-state (CGST + SGST)" : "inter-state (IGST)";
    warnings.push(
      `The supplier GSTIN has state code ${supplier.stateCode} and the place of supply has code ${place}. Check the selected ${treatment} GST treatment.`,
    );
  }
  if (!warnings.length) return null;
  return (
    <div className="bl-notice bl-review-warning">
      <TriangleAlert size={16} aria-hidden="true" />
      <div>
        <strong>GST details to review</strong>
        <ul>
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
        <p>You can still issue this {sale ? "invoice" : "purchase bill"}.</p>
      </div>
    </div>
  );
}

function DeliveryAddress({
  customer,
  invoices,
  value,
  onChange,
}: {
  customer: Party | undefined;
  invoices: readonly Invoice[];
  value: string;
  onChange: (address: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const recent = useMemo(() => {
    if (!customer) return [];
    const addresses = new Map<string, { address: string; date: string; number: string }>();
    for (const invoice of invoices) {
      if (invoice.kind !== "sale" || invoice.status !== "issued" || invoice.partyId !== customer.id)
        continue;
      const address = invoice.shipTo?.trim();
      if (
        !address ||
        address === invoice.party.address.trim() ||
        address === customer.address.trim()
      )
        continue;
      const key = address.toLowerCase().replace(/\s+/g, " ");
      const previous = addresses.get(key);
      if (!previous || previous.date <= invoice.date)
        addresses.set(key, { address, date: invoice.date, number: invoice.number });
    }
    return [...addresses.values()].toSorted((a, b) => b.date.localeCompare(a.date));
  }, [customer, invoices]);
  function applyAddress(address: string) {
    onChange(address);
    setOpen(false);
    field.current?.focus();
  }
  return (
    <div className="bl-delivery">
      <div className="bl-row">
        <label htmlFor="bl-ship-to">Ship to</label>
        <div className="bl-actions">
          {customer?.address.trim() && customer.address !== value && (
            <button
              type="button"
              className="bl-link"
              onClick={() => applyAddress(customer.address)}
            >
              Use billing address
            </button>
          )}
          {recent.length > 0 && (
            <button
              type="button"
              className="bl-link"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {open ? "Close" : "Recent addresses"}
            </button>
          )}
        </div>
      </div>
      {open && recent.length > 0 && (
        <div className="bl-recent-addresses" role="group" aria-label="Recent delivery addresses">
          {recent.map(({ address, date, number }) => (
            <button key={address} type="button" onClick={() => applyAddress(address)}>
              <span dir="auto">{address}</span>
              <small>
                {number} · {displayDate(date)}
              </small>
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={field}
        id="bl-ship-to"
        dir="auto"
        rows={3}
        maxLength={2000}
        value={value}
        placeholder="Optional · Street, city, state, PIN"
        onChange={(e) => onChange(e.target.value)}
      />
      {value.trim() && value.trim() !== customer?.address.trim() && (
        <p className="mt-1 text-xs text-muted-foreground">
          Check the place of supply. Changing this address leaves GST unchanged.
        </p>
      )}
    </div>
  );
}

type BillingProps = ScreenProps & { origin?: { label: string; route: ScreenProps["route"] } };
function Compose({
  p,
  r,
  d,
  cacheKey,
}: {
  p: BillingProps;
  r: ComposeRoute;
  d: Invoice | undefined;
  cacheKey: string;
}) {
  const { books, go, busy, save } = p,
    sale = r.kind === "sale",
    role = sale ? "customer" : "supplier",
    noun = sale ? "invoice" : "purchase bill";
  const canPost = !p.member || p.member.role === "accountant";
  const needsApproval = !!p.member && books.company.requireIssueApproval;
  const canIssue = canPost && !needsApproval;
  const quote =
    d?.quotationId || (sale && d?.fulfillment)
      ? books.quotations.find((q) => q.id === (d.quotationId ?? d.fulfillment?.orderId))
      : undefined;
  const source = quote ?? linkedOrder(books, d);
  const partyLocked = !!(d?.quotationId || d?.purchaseOrderId || d?.fulfillment);
  const defaultDays = sale ? (books.company.salesPaymentDays ?? 0) : 0;
  const editor = useEditor(
    cacheKey,
    {
      taxMode: d?.taxMode ?? "local",
      placeOfSupply: d?.placeOfSupply ?? "",
      shipTo: d?.shipTo ?? "",
      partyId: d?.partyId ?? r.partyId ?? "",
      date: d?.date ?? today(),
      dueDate: d?.dueDate ?? d?.date ?? paymentDueDate(today(), defaultDays),
      reference: d?.reference ?? "",
      notes: d?.notes ?? "",
      items: d?.items.map(line) ?? [line(r.suggestion?.item)],
    },
    d && { collection: "invoices", record: d },
  );
  const f = editor.value;
  const deliveryByCustomer = useRef(new Map<string, string>());
  function chooseParty(partyId: string) {
    if (!sale || partyId === f.partyId) return update({ partyId });
    if (f.partyId) deliveryByCustomer.current.set(f.partyId, f.shipTo);
    const nextParty = books.parties.find((customer) => customer.id === partyId);
    const items = f.items.map((row) => {
      const item = stock.get(row.itemId)?.item;
      if (
        !item ||
        row.unit !== item.unit ||
        row.rate !== rateText(customerRate(item, party?.salesTerms).rate)
      )
        return row;
      return { ...row, rate: rateText(customerRate(item, nextParty?.salesTerms).rate) };
    });
    return update({
      partyId,
      items,
      shipTo: deliveryByCustomer.current.get(partyId) ?? (f.partyId ? "" : f.shipTo),
    });
  }
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [sourceId, selectSource] = useState("");
  const converting = useRef(false);
  const day = today();
  const candidates = useMemo(() => {
    if (d || r.suggestion || !canPost) return [];
    const records = sale
      ? books.quotations.filter((q) => !q.salesOrder && quotationStatus(q, day) === "accepted")
      : books.orders.filter((order) => !order.fulfillments?.length && order.status === "confirmed");
    return records
      .filter(
        (record) =>
          !record.invoiceId && record.date <= day && (!r.partyId || record.partyId === r.partyId),
      )
      .reverse();
  }, [books, canPost, d, day, r.partyId, r.suggestion, sale]);
  const selected = candidates.find((record) => record.id === sourceId);
  async function convertSource() {
    if (!selected || editor.dirty || busy || converting.current) return;
    converting.current = true;
    fail("");
    try {
      const next = await save({
        type: sale ? "convertQuotation" : "convertOrder",
        id: selected.id,
      });
      const id = (sale ? next.quotations : next.orders).find(
        (x) => x.id === selected.id,
      )?.invoiceId;
      const draft = next.invoices.find((x) => x.id === id);
      if (
        !draft ||
        draft.status !== "draft" ||
        draft.kind !== r.kind ||
        (sale ? draft.quotationId : draft.purchaseOrderId) !== selected.id
      ) {
        fail("Could not verify the linked draft. Check the source document before retrying.");
        return;
      }
      go({ page: "compose", kind: r.kind, id: draft.id });
    } catch (e) {
      fail(message(e));
    } finally {
      converting.current = false;
    }
  }
  const [paste, setPaste] = useState<{
    index: number;
    message: string;
    error?: true;
    undo?: { items: Line[]; index: number; cleanIf?: typeof f };
  }>();
  const entry = useLineEntry(f.items.length, () =>
    update({ items: [...f.items, line(undefined, Number(f.items.at(-1)?.key ?? 0) + 1)] }),
  );
  function update(patch: Partial<typeof f>) {
    fail("");
    if (patch.items || patch.taxMode) setPaste(undefined);
    const next = { ...f, ...patch };
    editor.change(next, {
      companyId: books.company.id,
      route: r,
      label:
        [
          parties.find((x) => x.id === next.partyId)?.name ?? r.suggestion?.customer,
          next.items[0]?.description,
        ]
          .filter(Boolean)
          .join(" · ") || (sale ? "Sales invoice" : "Purchase bill"),
    });
    return next;
  }
  const [error, fail] = useState(""),
    [reviewing, show] = useState(false);
  const review = canIssue && reviewing;
  const parties = books.parties.filter((x) => x.role === role || x.role === "both"),
    party = parties.find((x) => x.id === f.partyId);
  const stock = useMemo(() => stockBalances(books), [books]);
  const history = useMemo(
    () => billingHistory(books, party?.id ?? "", r.kind, f.date),
    [books, party?.id, r.kind, f.date],
  );
  function changeLine(index: number, key: keyof Line, value: string) {
    update({ items: f.items.map((row, i) => (i === index ? { ...row, [key]: value } : row)) });
  }
  function pasteItems(event: ClipboardEvent<HTMLDivElement>, index: number) {
    const target = event.target;
    if (
      busy ||
      event.defaultPrevented ||
      !(target instanceof HTMLInputElement) ||
      !target.dataset.lineCell ||
      target.readOnly ||
      target.matches(":disabled")
    )
      return;
    const text = event.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !/[\r\n]/.test(text.trim())) {
      const column = target.dataset.lineCell;
      if (
        (column === "quantity" || column === "rate" || column === "tax") &&
        target.selectionStart === 0 &&
        target.selectionEnd === target.value.length
      ) {
        const value = normalizePastedNumber(text, column);
        if (value && value !== text) {
          event.preventDefault();
          changeLine(index, column, value);
        }
      }
      return;
    }
    event.preventDefault();
    let result;
    try {
      result = pasteLines(text, f.items, f.taxMode === "none");
    } catch (cause) {
      setPaste((previous) => ({
        ...previous,
        index,
        message: "Nothing pasted. " + message(cause),
        error: true,
      }));
      return;
    }
    const next = update({ items: result.items });
    setPaste({
      index,
      message: "Added " + result.added + (result.added === 1 ? " manual line." : " manual lines."),
      undo: { items: f.items, index, ...(editor.dirty ? {} : { cleanIf: next }) },
    });
  }
  function undoPaste() {
    const undo = paste?.undo;
    if (!undo) return;
    entry.container.ref.current
      ?.querySelectorAll<HTMLInputElement>("input[data-line-description]")
      .item(undo.index)
      ?.focus();
    if (undo.cleanIf === f) {
      editor.restore({ ...f, items: undo.items });
      setPaste(undefined);
    } else {
      update({ items: undo.items });
    }
  }
  function chooseStock(index: number, itemId: string) {
    const selected = stock.get(itemId)?.item;
    update({
      items: f.items.map((row, i) => {
        if (i !== index) return row;
        if (!selected) return { ...row, itemId: "" };
        return stockLine(row, selected, sale ? party?.salesTerms : undefined);
      }),
    });
  }
  const convert = (row: Line) => parseLine(row, f.taxMode === "none");
  const input: DocumentInput = { ...f, kind: r.kind, items: f.items.map(convert) },
    amount = calculate(input.items);
  const terms = sale ? party?.salesTerms : undefined;
  const limit = terms?.creditLimit;
  const exposure = history.exactOutstanding + BigInt(amount?.total ?? 0);
  const [scanMessage, scanned] = useState("");
  const skuIndex = useMemo(() => indexSkus(books.stockItems ?? []), [books.stockItems]);
  const changes = review && amount && !d?.fulfillment ? stockQuantities(input.items) : undefined;
  function validate(issue: boolean) {
    if (!party && partyLocked) return "Check the linked contact’s " + role + " role in Contacts.";
    if (!party) return "Select a " + role + (canPost ? " or add a contact." : ".");
    if (!f.date || !f.dueDate || f.dueDate < f.date)
      return "Enter both dates. The due date must be on or after the document date.";
    if (issue && f.date > today()) return "Future documents can only be saved as drafts.";
    for (const [i, item] of input.items.entries()) {
      const prefix = "Line " + (i + 1) + " — ";
      if (item.itemId && stock.get(item.itemId)?.item.unit !== item.unit)
        return prefix + "select the stock item again to use its current unit.";
      const reason = lineError(item);
      if (reason) return prefix + reason;
    }
    if (!amount) return "The amount is too large.";
    if (issue && !amount.total) return "Enter a positive document total.";
    return "";
  }
  async function submit(issue: boolean) {
    if (converting.current || (issue && !canIssue)) return;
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
    } else
      editor.leave(() => go(d ? { page: "invoice", id: d.id } : (p.origin?.route ?? list(sale))));
  };
  const actions = (
    <>
      {!review && (
        <Button variant="outline" disabled={busy} onClick={() => void submit(false)}>
          {needsApproval ? "Send for approval" : "Save draft"}
        </Button>
      )}
      {canIssue && (
        <Button disabled={busy} onClick={() => void submit(true)}>
          {review ? "Issue " + noun : "Review & issue"}
          <ArrowRight />
        </Button>
      )}
    </>
  );
  return (
    <>
      {editor.dialog}
      <Header
        title={(review ? "Review " : d ? "Edit " : "New ") + noun}
        label={
          review
            ? "Back to editing"
            : d
              ? "Draft"
              : (p.origin?.label ?? (sale ? "Sales invoices" : "Purchase bills"))
        }
        back={back}
      >
        {review ? <span>Confirm below after review</span> : actions}
      </Header>
      <Problem error={error} />
      {limit !== undefined && exposure > limit && (
        <div role="alert" className="bl-notice">
          <TriangleAlert size={16} />
          <span>
            Credit limit {money(limit)} exceeded by {formatPaise(exposure - BigInt(limit))}. Unpaid
            sales {formatPaise(history.exactOutstanding)}
            {amount && " plus this invoice " + money(amount.total)}. Unallocated advances are
            excluded.
          </span>
        </div>
      )}
      {review && party && amount ? (
        <>
          <div className="bl-notice">
            <LockKeyhole size={16} />
            <div>
              Issuing posts this {noun} and permanently locks its details.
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
          <GstReview company={books.company} party={party} input={input} />
          <Paper
            doc={{
              ...input,
              ...(quote ? { quotationTerms: quote.terms } : {}),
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
          <p className="mb-3 text-sm text-muted-foreground">
            {needsApproval
              ? "Send this draft to the owner for review. Each change requires a new approval."
              : canPost
                ? "Save a draft to finish later. Review the document before issuing it. Issuing locks the details."
                : "Save a draft for someone with posting access to review and issue."}
          </p>
          {candidates.length > 0 && (
            <div className="bl-source">
              <label htmlFor="bl-source">Start from</label>
              <ControlSelect
                id="bl-source"
                disabled={busy || editor.dirty}
                value={editor.dirty ? "" : (selected?.id ?? "")}
                onChange={(e) => selectSource(e.target.value)}
              >
                <option value="">
                  {editor.dirty
                    ? "Save or discard changes first"
                    : sale
                      ? "Accepted quotation"
                      : "Confirmed purchase order"}
                </option>
                {candidates.map((record) => (
                  <option key={record.id} value={record.id}>
                    {record.number} · {record.party.name} · {displayDate(record.date)} ·{" "}
                    {money(record.total)}
                  </option>
                ))}
              </ControlSelect>
              <Button
                variant="outline"
                disabled={!selected || busy || editor.dirty}
                onClick={() => void convertSource()}
              >
                Create linked draft
              </Button>
            </div>
          )}
          {r.suggestion && (
            <div className="mb-4 text-sm text-muted-foreground">
              Suggested for {r.suggestion.customer}. Verify the customer, dates, rate and GST
              treatment before issuing.
            </div>
          )}
          {source && (
            <div className="bl-notice">
              <LockKeyhole size={16} />
              <div>
                From {quote ? quote.number : "purchase order " + source.number} ·{" "}
                {!quote
                  ? "Check the supplier bill number and due date."
                  : quote.paymentDays === undefined
                    ? "Check the due date against the agreed terms."
                    : "Payment period of " + quote.paymentDays + " days from invoice."}
                {source.terms && (
                  <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{source.terms}</p>
                )}
              </div>
            </div>
          )}
          <div className="bl-fields">
            <div>
              <div className="bl-row">
                <label htmlFor="bl-party">{sale ? "Customer" : "Supplier"}</label>
                {canPost && !partyLocked && (
                  <button
                    className="bl-link"
                    onClick={() => p.editParty(undefined, (x) => chooseParty(x.id), role)}
                  >
                    <Plus size={13} />
                    Add contact
                  </button>
                )}
              </div>
              <ControlSelect
                id="bl-party"
                disabled={partyLocked || busy}
                value={f.partyId}
                onChange={(e) => chooseParty(e.target.value)}
              >
                <option value="">
                  {parties.length ? "Select a " + role : "No " + role + "s yet"}
                </option>
                {partyLocked && d && !party && (
                  <option value={d.partyId} disabled>
                    {d.party.name}
                  </option>
                )}
                {parties.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </ControlSelect>
              {party && (
                <small className="bl-party-balance">
                  {sale ? "To receive" : "To pay"} now · {formatPaise(history.exactOutstanding)}
                  {history.advance > 0 && <> · Available advance {money(history.advance)}</>}
                </small>
              )}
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
              <DateField
                required
                type="date"
                value={f.date}
                onChange={(e) =>
                  update({
                    date: e.target.value,
                    ...(quote?.paymentDays !== undefined
                      ? { dueDate: paymentDueDate(e.target.value, quote.paymentDays) }
                      : !d &&
                          defaultDays &&
                          f.date &&
                          f.dueDate === paymentDueDate(f.date, defaultDays)
                        ? { dueDate: paymentDueDate(e.target.value, defaultDays) }
                        : f.date === f.dueDate
                          ? { dueDate: e.target.value }
                          : {}),
                  })
                }
              />
            </label>
            <div>
              <label>
                Due date
                <DateField
                  required
                  type="date"
                  readOnly={quote?.paymentDays !== undefined}
                  min={f.date}
                  value={f.dueDate}
                  onChange={(e) => update({ dueDate: e.target.value })}
                />
              </label>
              {quote?.paymentDays === undefined && f.date && (
                <PaymentDays onPick={(days) => update({ dueDate: paymentDueDate(f.date, days) })} />
              )}
            </div>
          </div>
          <div className="bl-supply">
            <label>
              GST treatment
              <ControlSelect
                disabled={!!d?.fulfillment}
                value={f.taxMode}
                onChange={(e) =>
                  update({ taxMode: e.target.value as NonNullable<DocumentInput["taxMode"]> })
                }
              >
                <option value="local">Intra-state · CGST + SGST</option>
                <option value="interstate">Inter-state · IGST</option>
                <option value="none">No GST</option>
              </ControlSelect>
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
            {sale ? (
              <>
                {party && (
                  <div className="bl-bill-to">
                    <strong>Bill to · {party.name}</strong>
                    {party.taxId && <span>{party.taxId}</span>}
                    <p dir="auto">{party.address.trim() || "No billing address in Contacts"}</p>
                  </div>
                )}
                <DeliveryAddress
                  key={f.partyId}
                  customer={party}
                  invoices={books.invoices}
                  value={f.shipTo}
                  onChange={(shipTo) => update({ shipTo })}
                />
              </>
            ) : (
              <label>
                Ship to
                <textarea
                  id="bl-ship-to"
                  dir="auto"
                  rows={2}
                  maxLength={2000}
                  value={f.shipTo}
                  placeholder="Optional delivery address"
                  onChange={(e) => update({ shipTo: e.target.value })}
                />
              </label>
            )}
          </div>
          {d?.fulfillment && (
            <p className="bl-notice">
              Stock moved on delivery or receipt. To change quantities, delete this draft and bill
              the movement again.
            </p>
          )}
          <div {...entry.container} inert={!!d?.fulfillment} className="bl-section">
            <div className="bl-row mb-4">
              <h2 className="!mb-0">Line items</h2>
              <button type="button" className="bl-link" onClick={() => setShowShortcuts(true)}>
                Shortcuts
              </button>
            </div>
            {!d?.fulfillment && skuIndex.size > 0 && (
              <label className="mb-3 block">
                Scan or enter SKU
                <Input
                  autoComplete="off"
                  disabled={busy}
                  placeholder="Press Enter to add one unit"
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.repeat) return;
                    const field = event.currentTarget;
                    const id = skuIndex.get(field.value.trim().toLowerCase());
                    const item = id && stock.get(id)?.item;
                    field.select();
                    if (id === null) return scanned("Duplicate SKU. Choose the item manually.");
                    if (!item) return scanned("SKU not found. Check the code and try again.");
                    const items = scanStock(f.items, item, terms);
                    if (!items) return scanned("This document already has 500 lines.");
                    update({ items });
                    field.value = "";
                    scanned(
                      "Added one " + item.unit + " \u00b7 " + item.sku + " \u00b7 " + item.name,
                    );
                  }}
                />
                <small role="status">{scanMessage}</small>
              </label>
            )}
            {showShortcuts && (
              <Modal
                title="Keyboard and spreadsheet shortcuts"
                close={() => setShowShortcuts(false)}
              >
                <p className="text-sm leading-6">
                  Enter moves forward, Shift+Enter goes back and Ctrl+Enter adds a line. Paste
                  description, quantity, rate and optional GST, or all six columns. Pasted lines do
                  not move stock.
                </p>
              </Modal>
            )}
            {f.items.map((row, i) => {
              const result = calculate([convert(row)]);
              const balance = stock.get(row.itemId);
              const price = balance && history.lastPrice(row.itemId, row.unit);
              const suggested =
                sale &&
                balance &&
                balance.item.unit === row.unit &&
                customerRate(balance.item, terms);
              return (
                <div
                  key={row.key}
                  className="bl-line"
                  data-invalid={error && lineError(input.items[i]!) ? true : undefined}
                  onPaste={(event) => pasteItems(event, i)}
                >
                  {(stock.size > 0 || row.itemId) && (
                    <div className="bl-stock">
                      <ControlSelect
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
                      </ControlSelect>
                      {balance && (
                        <small>
                          On hand · {balance.onHand.toLocaleString("en-IN")} {balance.item.unit}
                        </small>
                      )}
                      {suggested &&
                        (suggested.label !== "List rate" ||
                          suggested.rate !== input.items[i]?.rate) && (
                          <small className="bl-last-price">
                            {suggested.label} · {money(suggested.rate)}
                            {suggested.rate !== input.items[i]?.rate && (
                              <button
                                type="button"
                                className="bl-link"
                                disabled={busy}
                                onClick={() => changeLine(i, "rate", rateText(suggested.rate))}
                              >
                                Use rate
                              </button>
                            )}
                          </small>
                        )}
                      {price && (
                        <small className="bl-last-price">
                          Last price · {money(price.rate)}
                          {row.unit && " / " + row.unit} · {price.number} ·{" "}
                          {displayDate(price.date)}
                          {input.items[i]?.rate !== price.rate && (
                            <button
                              type="button"
                              className="bl-link"
                              disabled={busy}
                              onClick={() => changeLine(i, "rate", rateText(price.rate))}
                            >
                              Use last price
                            </button>
                          )}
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
                          data-line-description={key === "description" || undefined}
                          data-line-cell={key}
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
                          onChange={(e) => changeLine(i, key, e.target.value)}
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
                  {paste?.index === i && (
                    <div className="bl-paste">
                      <div role={paste.error ? "alert" : "status"}>{paste.message}</div>
                      {paste.undo && (
                        <button type="button" className="bl-link" onClick={undoPaste}>
                          Undo paste
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            <Button variant="outline" {...entry.button}>
              <Plus /> Add line <kbd className="text-xs text-muted-foreground">Ctrl Enter</kbd>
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

function Detail({ p, d }: { p: BillingProps; d: Invoice }) {
  const { request, dialog } = useConfirmation();
  const { books, busy, go, save, pay } = p,
    sale = d.kind === "sale",
    draft = d.status === "draft",
    open = d.status === "issued",
    balance = d.total - d.paid - (d.credited ?? 0);
  const canPost = !p.member || p.member.role === "accountant";
  const canEditDraft = p.member?.role !== "viewer";
  const returns = books.notes.filter((n) => n.invoiceId === d.id);
  const order = linkedOrder(books, d);
  const history = books.payments.filter((x) => x.invoiceId === d.id);
  const activeReferences = (books.portalRecords ?? []).filter(
    (record) => sale && open && record.invoiceId === d.id && !record.inactive,
  );
  const hasActivePortalReferences = activeReferences.length > 0;
  const hasIrn = activeReferences.some((record) => record.kind === "irn");
  const ewayBills = activeReferences.filter((record) => record.kind === "eway");
  const advanceApplied = appliedAdvance(books, d.id);
  const asOf = today();
  const canApplyAdvance =
    canPost &&
    open &&
    balance > 0 &&
    d.date <= asOf &&
    (!books.company.lockedThrough || books.company.lockedThrough < asOf) &&
    (books.advances ?? []).some(
      (a) => a.partyId === d.partyId && a.kind === d.kind && availableAdvance(a) > 0,
    );
  const quantities = stockQuantities(d.items);
  const linked = (books.stockItems ?? []).filter((item) => quantities.has(item.id));
  const [error, fail] = useState("");
  const back = () => go(p.origin?.route ?? list(sale));
  function reverse(id: string, amount: number) {
    if (!canPost) return;
    const action = sale ? "Reverse receipt" : "Reverse payment";
    request({
      title: action + "?",
      description: `Reversing ${money(amount)} for ${d.number} corrects the books on the original date. No money moves.`,
      action,
      destructive: true,
      onConfirm: async () => {
        fail("");
        try {
          await save({ type: "reversePayment", id });
        } catch (e) {
          fail(message(e));
        }
      },
    });
  }
  function remove() {
    request({
      title: draft ? "Delete this draft?" : `Void ${d.number}?`,
      description: draft
        ? "This permanently deletes the draft and any unsaved edits."
        : `This reverses the ledger entries${linked.length ? " and stock movements" : ""}. You can’t undo this action.`,
      action: draft ? "Delete draft" : sale ? "Void invoice" : "Void bill",
      destructive: true,
      onConfirm: removeConfirmed,
    });
  }
  const removeConfirmed = useStableCallback(async () => {
    if (!canPost || busy || hasActivePortalReferences) return;
    try {
      await save({ type: draft ? "deleteDraft" : "voidInvoice", id: d.id });
      if (draft) {
        retained.delete(books.company.id + ":edit:" + d.id);
        back();
      }
    } catch (e) {
      fail(message(e));
    }
  });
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
      advanceApplied={advanceApplied}
      stamp={
        draft
          ? "Draft"
          : !open
            ? "Void"
            : !balance
              ? d.credited || advanceApplied
                ? "Settled"
                : "Paid"
              : advanceApplied
                ? "Partially settled"
                : d.paid
                  ? "Part paid"
                  : d.credited
                    ? "Adjusted"
                    : "Unpaid"
      }
    />
  );
  return (
    <>
      {dialog}
      <Header
        label={p.origin?.label ?? (sale ? "Sales invoices" : "Purchase bills")}
        back={back}
        title={d.number || (sale ? "Draft invoice" : "Draft purchase bill")}
      >
        <Button variant="outline" onClick={() => window.print()}>
          <Printer />
          Print / Save PDF
        </Button>
        {canApplyAdvance && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => go({ page: "advances", invoiceId: d.id })}
          >
            Apply advance
          </Button>
        )}
        {draft && canEditDraft && (
          <Button disabled={busy} onClick={() => go({ page: "compose", kind: d.kind, id: d.id })}>
            <Pencil />
            Edit draft
          </Button>
        )}
        {canPost && open && balance > 0 && (
          <Button disabled={busy} onClick={() => pay(d)}>
            {sale ? "Record payment" : "Pay bill"}
          </Button>
        )}
      </Header>
      <Problem error={error} />
      {draft && d.approval && (
        <div className="bl-notice">
          <div>
            <strong>
              {d.approval.returned ? "Returned for changes" : "Awaiting owner approval"}
            </strong>
            <p>
              {d.approval.returned ??
                "Submitted by " + d.approval.submittedBy + " · Revision " + d.approval.revision}
            </p>
          </div>
          <Button variant="outline" onClick={() => go({ page: "control" })}>
            Control centre
          </Button>
        </div>
      )}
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
                    : advanceApplied
                      ? "Settled in full"
                      : d.credited
                        ? "Settled with returns"
                        : "Paid in full"}
            </p>
          </div>
          {sale && open && (
            <div className="bl-box bl-portal">
              <button
                type="button"
                className="bl-link"
                onClick={() => go({ page: "portal", invoiceId: d.id })}
              >
                E-invoice &amp; e-way bills <ArrowRight size={13} aria-hidden="true" />
              </button>
              <p>
                {hasIrn
                  ? "IRN recorded"
                  : !p.member && !ewayBills.length
                    ? "Add an IRN in the register to generate an e-way bill."
                    : "No active IRN recorded"}
              </p>
              {ewayBills.length === 1 && ewayBills[0] && (
                <p className="tabular-nums">
                  E-way bill {ewayBills[0].number}
                  {ewayBills[0].validThrough && (
                    <span className="block">
                      Valid through {displayDate(ewayBills[0].validThrough)}
                    </span>
                  )}
                </p>
              )}
              {ewayBills.length > 1 && <p>{ewayBills.length} e-way bills recorded</p>}
              {!p.member && hasIrn && !ewayBills.length && (
                <Button
                  className="mt-3 w-full"
                  disabled={busy}
                  onClick={() => go({ page: "portal", invoiceId: d.id, generateFrom: "invoice" })}
                >
                  <Truck aria-hidden="true" /> Generate e-way bill
                </Button>
              )}
            </div>
          )}
          {sale && canPost && (open || (draft && d.recurringSourceId)) && (
            <div className="bl-box bl-recurring">
              <RecurringSales key={d.id} p={p} source={d} />
            </div>
          )}
          {d.quotationId && (
            <button
              className="bl-box text-left hover:underline"
              onClick={() => go({ page: "quotations", id: d.quotationId! })}
            >
              View quotation {books.quotations.find((q) => q.id === d.quotationId)?.number}
            </button>
          )}
          {order && (
            <button
              className="bl-box text-left hover:underline"
              onClick={() => go({ page: "orders", id: order.id })}
            >
              View purchase order {order.number}
            </button>
          )}
          {(returns.length > 0 || (canPost && open && balance > 0)) && (
            <div className="bl-box grid gap-3">
              <h3>{sale ? "Credit notes" : "Debit notes"}</h3>
              {returns.map((n) => (
                <button
                  className="flex justify-between text-xs hover:underline"
                  key={n.id}
                  onClick={() => go({ page: "notes", id: n.id })}
                >
                  {n.number}
                  {n.reversed ? " · Reversed" : ""}
                  <span>{money(n.total)}</span>
                </button>
              ))}
              {canPost && open && balance > 0 && (
                <Button
                  variant="outline"
                  onClick={() => go({ page: "notes", invoiceId: d.id, create: true })}
                >
                  Create {sale ? "credit" : "debit"} note
                </Button>
              )}
            </div>
          )}
          <div className="bl-box">
            <h3>Direct payment history</h3>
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
                  ) : canPost ? (
                    <button
                      type="button"
                      className="bl-link"
                      disabled={busy}
                      onClick={() => reverse(x.id, x.amount)}
                    >
                      {sale ? "Reverse receipt" : "Reverse payment"}
                    </button>
                  ) : null}
                </div>
              ))
            ) : (
              <p>No direct payments recorded.</p>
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
          {canPost && (draft || (open && !d.paid && !d.credited)) && (
            <div className="grid gap-2">
              <Button
                variant="outline"
                className="bl-danger"
                disabled={busy || hasActivePortalReferences}
                aria-describedby={hasActivePortalReferences ? "bl-portal-void" : undefined}
                onClick={remove}
              >
                <Trash2 />
                {draft ? "Delete draft" : sale ? "Void invoice" : "Void bill"}
              </Button>
              {hasActivePortalReferences && (
                <p id="bl-portal-void" className="text-xs text-muted-foreground">
                  An active IRN or e-way bill prevents voiding this invoice.
                </p>
              )}
            </div>
          )}
        </aside>
      </div>
      {createPortal(<div className="bl-print">{paper}</div>, document.body)}
    </>
  );
}
function Studio({ p }: { p: ScreenProps }) {
  const {
    books: { company, invoices },
    busy,
    go,
    save,
  } = p;
  const editor = useEditor(company.id + ":template", company.template, {
    collection: "template",
    companyId: company.id,
    record: company.template,
  });
  const t = editor.value,
    patch = useStableCallback((v: Partial<Template>) => editor.change({ ...t, ...v }));
  const sales = useMemo(
    () => invoices.filter((d) => d.kind === "sale" && d.status !== "void").reverse(),
    [invoices],
  );
  const [invoiceId, selectInvoice] = useState(sales[0]?.id ?? "");
  const invoice = sales.find((d) => d.id === invoiceId);
  const page = useRef<HTMLDivElement>(null);
  const [error, fail] = useState(""),
    [saves, setSaves] = useState(0);
  async function persist() {
    if (!t.title.trim()) return fail("Enter a title for sales invoices.");
    fail("");
    try {
      await save({ type: "saveTemplate", template: t });
      editor.clear();
      setSaves(saves + 1);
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
  const sample: Invoice = {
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
  const preview = invoice ? { ...invoice, company: sample.company } : sample;
  const button = (
    <Button disabled={busy || !editor.dirty} onClick={() => void persist()}>
      Save style
    </Button>
  );
  return (
    <>
      {editor.dialog}
      <Header
        title="Invoice style"
        label="Settings"
        back={() => {
          if (!busy) editor.leave(() => go({ page: "settings" }));
        }}
      >
        {saves > 0 && !editor.dirty && <span role="status">Style saved</span>}
        {button}
      </Header>
      <Problem error={error} />
      <p className="bl-scope">
        Applies to drafts and new documents for <strong>{company.name}</strong>. Issued documents
        keep their original design.
      </p>
      <div className="bl-studio">
        <div className="bl-controls">
          <section className="bl-customize">
            <h2>Layout, colour &amp; type</h2>
            <fieldset disabled={busy}>
              <label>
                Layout
                <ControlSelect
                  value={t.layout}
                  onChange={(e) => patch({ layout: e.target.value as Template["layout"] })}
                >
                  <option value="modern">Modern</option>
                  <option value="classic">Classic</option>
                  <option value="minimal">Minimal</option>
                </ControlSelect>
              </label>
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
              <div className="grid grid-cols-2 gap-3">
                <label>
                  Typeface
                  <ControlSelect
                    value={t.font ?? (t.layout === "classic" ? "serif" : "sans")}
                    onChange={(e) =>
                      patch({ font: e.target.value as NonNullable<Template["font"]> })
                    }
                  >
                    <option value="sans">Sans serif</option>
                    <option value="serif">Serif</option>
                    <option value="mono">Monospace</option>
                  </ControlSelect>
                </label>
                <label>
                  Spacing
                  <ControlSelect
                    value={t.spacing ?? "normal"}
                    onChange={(e) =>
                      patch({ spacing: e.target.value as NonNullable<Template["spacing"]> })
                    }
                  >
                    <option value="compact">Compact</option>
                    <option value="normal">Normal</option>
                    <option value="roomy">Roomy</option>
                  </ControlSelect>
                </label>
                <label>
                  Heading
                  <ControlSelect
                    value={t.heading ?? "left"}
                    onChange={(e) =>
                      patch({ heading: e.target.value as NonNullable<Template["heading"]> })
                    }
                  >
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </ControlSelect>
                </label>
                <label>
                  Table borders
                  <ControlSelect
                    value={t.rules ?? "lines"}
                    onChange={(e) =>
                      patch({ rules: e.target.value as NonNullable<Template["rules"]> })
                    }
                  >
                    <option value="lines">Rows</option>
                    <option value="grid">Grid</option>
                    <option value="plain">None</option>
                  </ControlSelect>
                </label>
              </div>
            </fieldset>
          </section>
          <section className="bl-customize">
            <h2>Invoice details, logo &amp; payments</h2>
            <fieldset disabled={busy}>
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
            </fieldset>
          </section>
          {editor.dirty && (
            <div className="bl-preview-actions">
              <Button
                variant="outline"
                onClick={() => page.current?.scrollIntoView({ block: "nearest" })}
              >
                View preview
              </Button>
              {button}
            </div>
          )}
        </div>
        <div className="bl-preview">
          <div className="bl-row">
            <strong>Live preview</strong>
            {sales.length ? (
              <ControlSelect
                aria-label="Invoice to preview"
                value={invoice?.id ?? ""}
                onChange={(e) => selectInvoice(e.target.value)}
              >
                <option value="">Sample invoice</option>
                {sales.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.number || "Draft"} · {d.party.name}
                  </option>
                ))}
              </ControlSelect>
            ) : (
              <span className="bl-hint">Sample invoice</span>
            )}
          </div>
          <div key={preview.id} className="bl-preview-page" ref={page}>
            <Paper
              doc={preview}
              advanceApplied={invoice ? appliedAdvance(p.books, invoice.id) : 0}
              stamp={invoice ? "Preview" : "Sample"}
              preview
            />
          </div>
          {(t.upiId || t.bankDetails) &&
            invoice &&
            (invoice.status === "draft" ||
              invoice.paid + (invoice.credited ?? 0) === invoice.total) && (
              <p className="bl-hint mt-3">Select the sample invoice to preview payment details.</p>
            )}
        </div>
      </div>
    </>
  );
}
export function Billing(p: BillingProps) {
  const r = p.route;
  if (r.page !== "compose" && r.page !== "invoice" && r.page !== "template") return null;
  if (r.page === "template" && p.member) return null;
  if (r.page === "compose" && p.member?.role === "viewer") return null;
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
