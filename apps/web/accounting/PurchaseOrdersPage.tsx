import { remaining } from "./fulfillment";
import { FulfillmentPanel } from "./FulfillmentPanel";
import { canPost } from "./members";
import { useLineEntry } from "./useLineEntry";
import { DateField } from "./DateField";
import { useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardList,
  Pencil,
  Plus,
  Printer,
  Trash2,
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
import { decimal, rateText, stockBalances } from "./inventory.ts";
import type { PurchaseOrder, PurchaseOrderCommand } from "./purchaseOrders.ts";
import "./accounts.css";
import "./quotations.css";
import "./purchaseOrders.css";

const list = { page: "orders" } as const;
const labels = {
  draft: "Draft",
  confirmed: "Confirmed",
  converted: "Converted",
  cancelled: "Cancelled",
};

function Badge({ order }: { order: PurchaseOrder }) {
  return (
    <span className={"ac-tag po-" + order.status}>
      {order.fulfillments?.length
        ? remaining(order, []).some(Boolean)
          ? "Part received"
          : "Received"
        : labels[order.status]}
    </span>
  );
}

function Register({ books, go, member }: ScreenProps) {
  const [query, search] = useState("");
  const [filter, select] = useState("");
  const term = query.trim().toLowerCase();
  const when = today();
  const pastExpectedDate = (order: PurchaseOrder) =>
    order.status === "confirmed" &&
    !!order.expectedDate &&
    order.expectedDate < when &&
    remaining(order, []).some(Boolean);
  const matchingItem = (record: PurchaseOrder) =>
    term
      ? record.items.find((line) => line.description.toLowerCase().includes(term))?.description
      : undefined;
  const matches = books.orders
    .filter(
      (order) =>
        (filter === "late" ? pastExpectedDate(order) : !filter || order.status === filter) &&
        (!term ||
          [
            order.number,
            order.party.name,
            order.reference,
            ...(order.fulfillments ?? []).map((m) => m.number),
          ].some((value) => value.toLowerCase().includes(term)) ||
          !!matchingItem(order)),
    )
    .reverse();
  const unfinished = [
    undefined,
    ...books.orders.filter((order) => order.status === "draft"),
  ].flatMap((order) => {
    const key = editorKey(books, order);
    const draft = pending.get(key);
    if (!draft) return [];
    const name = books.parties.find((party) => party.id === draft.partyId)?.name;
    const label = [order?.number ?? "New order", name, draft.rows[0]?.description]
      .filter(Boolean)
      .join(" · ");
    return [{ key, label, route: { ...list, create: true, ...(order && { id: order.id }) } }];
  });
  return (
    <div className="ac">
      <header className="ac-row">
        <h1>Purchase orders</h1>
        <Button disabled={!canPost(member)} onClick={() => go({ ...list, create: true })}>
          <Plus /> New purchase order
        </Button>
      </header>
      <UnfinishedDocuments entries={unfinished} go={go} />
      {!!books.orders.length && (
        <div className="ac-row">
          <div className="w-full max-w-[330px]">
            <Input
              size="lg"
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Number, supplier, reference or item"
              aria-label="Search purchase orders"
            />
          </div>
          <ControlSelect
            aria-label="Filter purchase orders"
            value={filter}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">All statuses</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
            <option value="late">Past expected delivery</option>
          </ControlSelect>
        </div>
      )}
      {(term || filter) && matches.length > 0 && (
        <div className="ac-tools">
          <small role="status">
            {matches.length} of {books.orders.length} orders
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
          aria-label="Purchase order register"
          tabIndex={0}
          className="ac-grid qt-register po-register"
        >
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Supplier</th>
                <th>Expected delivery</th>
                <th>Status</th>
                <th className="ac-num">Total</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((order) => {
                const item = matchingItem(order);
                return (
                  <tr key={order.id}>
                    <td>
                      <InlineButton onClick={() => go({ ...list, id: order.id })}>
                        {order.number}
                      </InlineButton>
                      <small className="block">{displayDate(order.date)}</small>
                    </td>
                    <td>
                      <InlineButton tone="muted" onClick={() => go({ ...list, id: order.id })}>
                        <bdi>{order.party.name}</bdi>
                      </InlineButton>
                      {order.reference && <small className="block">{order.reference}</small>}
                      {item && <small className="qt-match">Item · {item}</small>}
                    </td>
                    <td>
                      {order.expectedDate ? displayDate(order.expectedDate) : "—"}
                      {pastExpectedDate(order) && (
                        <span className="block text-xs text-loss">Past expected date</span>
                      )}
                    </td>
                    <td>
                      <Badge order={order} />
                    </td>
                    <td className="ac-num">{money(order.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ac-empty">
          <ClipboardList />
          {books.orders.length ? (
            <>
              <h2>No matching orders</h2>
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
              <h2>Place an order with a supplier</h2>
              <p>
                Review quantities, GST and delivery dates. Convert a confirmed order to a draft bill
                when the supplier invoices you.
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
  mode: PurchaseOrder["taxMode"];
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

function parse(row: Line, mode: PurchaseOrder["taxMode"]): Item {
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

function initialForm(books: ScreenProps["books"], source?: PurchaseOrder) {
  return {
    partyId: source?.partyId ?? "",
    date: source?.date ?? today(),
    expectedDate: source?.expectedDate ?? "",
    reference: source?.reference ?? "",
    notes: source?.notes ?? "",
    terms: source?.terms ?? "",
    placeOfSupply: source?.placeOfSupply ?? "",
    shipTo: source?.shipTo ?? books.company.address,
    taxMode: source?.taxMode ?? "local",
    rows: source?.items.map((item, index) => line(index, item)) ?? [line(0)],
  };
}
const pending = createDraftStore<ReturnType<typeof initialForm>>("orders");
function editorKey(books: ScreenProps["books"], source?: PurchaseOrder) {
  return books.company.id + ":" + (source?.id ?? "new");
}

function Editor({ p, source }: { p: ScreenProps; source: PurchaseOrder | undefined }) {
  const { request, dialog } = useConfirmation();
  const { books, go, save, busy, editParty } = p;
  const key = editorKey(books, source);
  const [form, setForm] = useState(() => pending.get(key) ?? initialForm(books, source));
  const [error, fail] = useState("");
  const suppliers = books.parties.filter((person) => person.role !== "customer");
  const balances = useMemo(() => stockBalances(books), [books]);
  const items = form.rows.map((row) => parse(row, form.taxMode));
  const entry = useLineEntry(form.rows.length, () =>
    update({ rows: [...form.rows, line(form.rows.at(-1)!.key + 1)] }),
  );
  const amount = calculate(items);
  function update(change: Partial<typeof form>) {
    const next = { ...form, ...change };
    setForm(next);
    pending.set(key, next, undefined, source && { collection: "orders", record: source });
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
      title: "Discard purchase order changes?",
      description: source
        ? "You’ll lose your unsaved edits. The saved draft will stay unchanged."
        : "You’ll lose this unsaved purchase order.",
      action: "Discard changes",
      destructive: true,
      onConfirm: () => {
        pending.delete(key);
        leave();
      },
    });
  }
  const editor = useRef<HTMLFieldSetElement>(null);
  async function submit() {
    if (busy) return;
    const badDate = editor.current?.querySelector<HTMLInputElement>(".date-field input:invalid");
    if (badDate) {
      badDate.focus();
      return fail(badDate.validationMessage || "Check the order and expected delivery dates.");
    }
    if (!suppliers.some((party) => party.id === form.partyId)) return fail("Choose a supplier.");
    if (!form.date) return fail("Enter an order date.");
    if (form.expectedDate && form.expectedDate < form.date)
      return fail("Expected delivery cannot precede the order date.");
    const invalid = items.findIndex((item) => !item.description.trim() || !calculate([item]));
    if (invalid >= 0)
      return fail(
        "Check line " +
          (invalid + 1) +
          ". Enter a description, positive whole quantity, rate and GST from 0 to 100%.",
      );
    if (!amount?.total) return fail("Check the order total. It must be positive and within range.");
    const { rows: _, ...details } = form;
    try {
      const next = await save({
        type: "saveOrder",
        ...(source && { id: source.id }),
        order: { ...details, items },
      });
      pending.delete(key);
      go({ ...list, id: source?.id ?? next.orders.at(-1)!.id });
    } catch (err) {
      fail(err instanceof Error ? err.message : "Unable to save the purchase order.");
    }
  }
  return (
    <div className="ac">
      {dialog}
      <InlineButton tone="muted" onClick={back}>
        <ArrowLeft size={14} /> {source?.number ?? "Purchase orders"}
      </InlineButton>
      <div className="ac-row">
        <h1>{source ? "Edit " + source.number : "New purchase order"}</h1>
        <Button disabled={busy} onClick={() => void submit()}>
          Save and review <ArrowRight />
        </Button>
      </div>
      {error && <p className="text-destructive">{error}</p>}
      <p className="text-sm text-muted-foreground">
        Choose a supplier, check delivery dates and add items. Save a draft to review before
        confirming the order.
      </p>
      <fieldset ref={editor} disabled={busy} className="qt-editor">
        <div className="qt-fields">
          <div className="grid min-w-0 gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="po-supplier">Supplier</label>
              <InlineButton
                onClick={() =>
                  editParty(undefined, (party) => update({ partyId: party.id }), "supplier")
                }
              >
                <Plus size={13} /> Add supplier
              </InlineButton>
            </div>
            <ControlSelect
              id="po-supplier"
              aria-label="Supplier"
              value={form.partyId}
              onChange={(e) => update({ partyId: e.target.value })}
            >
              <option value="">Choose a supplier</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </ControlSelect>
          </div>
          <label>
            Order date
            <DateField
              required
              nativeInput
              size="lg"
              type="date"
              value={form.date}
              onChange={(e) => update({ date: e.target.value })}
            />
          </label>
          <label>
            Expected delivery
            <DateField
              nativeInput
              size="lg"
              type="date"
              min={form.date}
              value={form.expectedDate}
              onChange={(e) => update({ expectedDate: e.target.value })}
            />
          </label>
          <label>
            Tax treatment
            <ControlSelect
              aria-label="Tax treatment"
              value={form.taxMode}
              onChange={(e) => update({ taxMode: e.target.value as PurchaseOrder["taxMode"] })}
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
            Supplier quote reference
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
            <small>Whole quantities · Rates exclude GST</small>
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
                  {row.itemId && (
                    <small className="col-span-full">
                      On hand · {balances.get(row.itemId)?.onHand.toLocaleString("en-IN") ?? "—"}{" "}
                      {row.unit}
                    </small>
                  )}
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
              Notes for supplier
              <textarea
                rows={2}
                maxLength={5000}
                value={form.notes}
                onChange={(e) => update({ notes: e.target.value })}
              />
            </label>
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
          <small>Only issued bills affect stock and balances.</small>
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

function Sheet({ order, books }: { order: PurchaseOrder; books: ScreenProps["books"] }) {
  const template = order.company.template;
  const logo = template.logo?.startsWith("logo-") ? books.logos?.[template.logo] : template.logo;
  return (
    <article className="qt-sheet" style={{ "--accent": template.accent } as CSSProperties}>
      <header>
        <div>
          {logo && <img src={logo} alt={order.company.name} />}
          <h2>Purchase order</h2>
          <b>{order.number}</b>
        </div>
        <dl>
          <dt>Order date</dt>
          <dd>{displayDate(order.date)}</dd>
          {order.expectedDate && (
            <>
              <dt>Expected delivery</dt>
              <dd>{displayDate(order.expectedDate)}</dd>
            </>
          )}
          <dt>Status</dt>
          <dd className={"po-print-" + order.status}>
            {order.status === "converted" ? "Confirmed" : labels[order.status]}
          </dd>
        </dl>
      </header>
      <div className="qt-address">
        <Address label="Buyer" person={order.company} />
        <Address label="Supplier" person={order.party} />
      </div>
      {(order.shipTo || order.placeOfSupply || order.reference) && (
        <div className="qt-address">
          {order.reference && (
            <div>
              <small>Supplier quote reference</small>
              {order.reference}
            </div>
          )}
          {order.placeOfSupply && (
            <div>
              <small>Place of supply</small>
              {order.placeOfSupply}
            </div>
          )}
          {order.shipTo && (
            <div>
              <small>Ship to</small>
              <p>{order.shipTo}</p>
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
            {order.taxMode !== "none" && <th>GST</th>}
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item, index) => (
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
              {order.taxMode !== "none" && <td>{item.taxBps / 100}%</td>}
              <td>{money(totals([item]).total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Summary amount={order} mode={order.taxMode} />
      {order.notes && (
        <section>
          <small>Notes</small>
          <p>{order.notes}</p>
        </section>
      )}
      {order.terms && (
        <section>
          <small>Terms and conditions</small>
          <p>{order.terms}</p>
        </section>
      )}
      <footer>Prices in INR · {order.number}</footer>
    </article>
  );
}

function Review({ p, order }: { p: ScreenProps; order: PurchaseOrder }) {
  const { request, dialog } = useConfirmation();
  const { go, save, books, busy: saving } = p;
  const busy = saving || !canPost(p.member);
  const [error, fail] = useState("");
  const { id, status, number } = order;
  const linked = books.invoices.find((bill) => bill.id === order.invoiceId);
  const sheet = <Sheet order={order} books={books} />;
  const key = editorKey(books, order);
  const unfinished = status === "draft" && pending.has(key);
  async function perform(command: PurchaseOrderCommand) {
    fail("");
    try {
      const next = await save(command);
      if (command.type === "cancelOrder") pending.delete(key);
      if (command.type === "convertOrder") {
        const invoiceId = next.orders.find((entry) => entry.id === id)?.invoiceId;
        if (invoiceId) go({ page: "invoice", id: invoiceId });
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : "Unable to update the purchase order.");
    }
  }
  function confirm() {
    request({
      title: "Confirm " + number + "?",
      description: (
        <>
          This locks the order for <bdi>{order.party.name}</bdi> at {money(order.total)}. You can
          still cancel it before conversion. Share the PDF with the supplier yourself.
        </>
      ),
      action: "Confirm order",
      onConfirm: () => perform({ type: "confirmOrder", id }),
    });
  }
  function cancel() {
    request({
      title: "Cancel " + number + "?",
      description: (
        <>
          The order will stay on file and cannot be reopened.{" "}
          {unfinished && "Unsaved changes will be lost. "}This does not notify{" "}
          <bdi>{order.party.name}</bdi>.
        </>
      ),
      action: "Cancel order",
      destructive: true,
      onConfirm: () => perform({ type: "cancelOrder", id }),
    });
  }
  return (
    <div className="ac po-review">
      {dialog}
      <InlineButton tone="muted" onClick={() => go(list)}>
        <ArrowLeft size={14} /> Purchase orders
      </InlineButton>
      <header className="ac-row">
        <div className="ac-tools">
          <h1>{number}</h1>
          <Badge order={order} />
        </div>
        <div className="ac-tools">
          {(status === "draft" || (status === "confirmed" && !order.fulfillments?.length)) && (
            <Button variant="ghost-destructive" disabled={busy} onClick={cancel}>
              Cancel order
            </Button>
          )}
          {status === "draft" && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => go({ ...list, id, create: true })}
            >
              <Pencil /> Edit
            </Button>
          )}
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> Print / Save PDF
          </Button>
        </div>
      </header>
      <div className="qt-action ac-row">
        {unfinished ? (
          <p>
            Showing the saved draft. Open Edit to finish or discard your changes before confirming.
          </p>
        ) : status === "draft" && order.date > today() ? (
          <p>You can confirm this order from {displayDate(order.date)}.</p>
        ) : status === "draft" ? (
          <>
            <p>Check the supplier, items, taxes and delivery details before confirming.</p>
            <Button disabled={busy} onClick={confirm}>
              <Check /> Confirm order
            </Button>
          </>
        ) : order.fulfillments?.length ? (
          <p>Create bills against the receipts below.</p>
        ) : status === "confirmed" ? (
          <>
            <p>
              When the supplier invoices you, create a draft bill. Stock and balances change only
              when you issue it.
            </p>
            <Button disabled={busy} onClick={() => void perform({ type: "convertOrder", id })}>
              Convert to bill <ArrowRight />
            </Button>
          </>
        ) : status === "cancelled" ? (
          <p>This order was cancelled. Stock and balances are unchanged.</p>
        ) : linked ? (
          <>
            <p>
              {linked.status === "draft"
                ? "Check the supplier bill number, date and amount before issuing."
                : linked.status === "void"
                  ? "The linked bill was voided."
                  : "The linked bill was issued."}
            </p>
            <Button onClick={() => go({ page: "invoice", id: linked.id })}>
              {linked.number || "Open draft bill"} <ArrowRight />
            </Button>
          </>
        ) : (
          <p role="alert">The linked bill is unavailable. Refresh the books to check the link.</p>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {status === "confirmed" && <FulfillmentPanel key={id} p={p} order={order} />}
      {sheet}
      {createPortal(<div className="qt-print">{sheet}</div>, document.body)}
    </div>
  );
}

export function PurchaseOrdersPage(p: ScreenProps) {
  const { route, books } = p;
  if (route.page !== "orders") return null;
  const order = books.orders.find((entry) => entry.id === route.id);
  if (route.id && !order)
    return (
      <div className="ac ac-empty">
        <h2>Purchase order unavailable</h2>
        <Button onClick={() => p.go(list)}>All purchase orders</Button>
      </div>
    );
  if (route.create && (!order || order.status === "draft"))
    return <Editor key={editorKey(books, order)} p={p} source={order} />;
  if (order) return <Review key={order.id} p={p} order={order} />;
  return <Register key={books.company.id} {...p} />;
}
