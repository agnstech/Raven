import { RegisterSummary } from "./RegisterSummary";
import { PackageSearch, PackageX, Warehouse, ScanBarcode, Barcode } from "lucide-react";
import { Warehouses } from "./Warehouses";
import { InventoryBarcodes } from "./InventoryBarcodes";
import { canPost } from "./members";
import { LedgerExport } from "./LedgerExport";
import { DateField } from "./DateField";
import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Download, Package, Pencil, Plus, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { displayDate, today, type ScreenProps } from "./books.ts";
import { formatPaise as money } from "./financialStatements.ts";
import { valuationCsv, valuationReport, valueStock } from "./costing.ts";
import { inventoryReconciliation } from "./inventoryReconciliation.ts";
import { Modal, labelClass } from "./Common.tsx";
import {
  decimal,
  rateText,
  stockBalances,
  stockMatches,
  isHsnCode,
  usesStockItem,
  type StockItem,
} from "./inventory.ts";
import "./accounts.css";
import "./inventory.css";

const quantity = (value: number | bigint) => value.toLocaleString("en-IN");
const amount = (value: bigint | null) => (value === null ? "—" : money(value));
const documentLabels = {
  sale: "Sale",
  purchase: "Purchase",
  credit: "Credit note",
  debit: "Debit note",
};

function ItemEditor({
  p,
  item,
  close,
}: {
  p: ScreenProps;
  item: StockItem | undefined;
  close: () => void;
}) {
  const [error, setError] = useState("");
  const unitLocked = item && usesStockItem(p.books, item.id);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (p.busy) return;
    const data = new FormData(event.currentTarget);
    const field = (key: string) => String(data.get(key) ?? "").trim();
    const rate = decimal(field("rate"));
    const hsn = field("hsn");
    if (hsn && !isHsnCode(hsn))
      return setError("Use 4, 6 or 8 digits for HSN/SAC, or leave it blank.");
    const cost = field("openingUnitCost");
    const openingUnitCost = cost ? decimal(cost) : undefined;
    if (openingUnitCost !== undefined && !Number.isSafeInteger(openingUnitCost))
      return setError(
        "Enter a non-negative opening cost with up to two decimal places or leave it blank.",
      );
    const taxBps = decimal(field("tax"));
    if (!Number.isSafeInteger(rate))
      return setError("Enter a non-negative rate with up to two decimal places.");
    if (!Number.isSafeInteger(taxBps) || taxBps > 10000)
      return setError("Enter GST from 0 to 100% with up to two decimal places.");
    setError("");
    try {
      await p.save({
        type: "saveStockItem",
        ...(item ? { id: item.id } : {}),
        item: {
          name: field("name"),
          sku: field("sku"),
          unit: field("unit"),
          hsn,
          openingQty: Number(field("openingQty")),
          ...(openingUnitCost === undefined ? {} : { openingUnitCost }),
          reorderLevel: Number(field("reorderLevel")),
          rate,
          taxBps,
        },
      });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the item.");
    }
  }
  return (
    <Modal
      title={item ? "Edit item" : "New item"}
      close={() => {
        if (!p.busy) close();
      }}
    >
      <form onSubmit={submit} onInput={() => setError("")}>
        <fieldset disabled={p.busy} className="grid min-w-0 grid-cols-2 gap-4">
          <label className={labelClass + " col-span-2"}>
            Item name
            <Input required name="name" maxLength={160} defaultValue={item?.name} />
          </label>
          <label className={labelClass}>
            SKU
            <Input required name="sku" maxLength={64} defaultValue={item?.sku} />
          </label>
          <label className={labelClass}>
            Unit
            <Input
              required
              name="unit"
              maxLength={50}
              readOnly={unitLocked}
              defaultValue={item?.unit ?? "pcs"}
            />
          </label>
          {unitLocked && (
            <small className="col-span-2">
              The unit is fixed because this item appears on a document.
            </small>
          )}
          <label className={labelClass}>
            Opening quantity
            <Input
              required
              name="openingQty"
              onFocus={(e) => e.currentTarget.select()}
              inputMode="numeric"
              pattern="[0-9]+"
              defaultValue={item?.openingQty ?? 0}
            />
          </label>
          <label className={labelClass}>
            Opening unit cost (₹)
            <Input
              name="openingUnitCost"
              onFocus={(e) => e.currentTarget.select()}
              inputMode="decimal"
              placeholder="Optional"
              defaultValue={
                item?.openingUnitCost === undefined ? "" : rateText(item.openingUnitCost)
              }
            />
          </label>
          <small className="col-span-2">
            Enter cost before GST. Leave blank if unknown. Zero means the stock was free.{" "}
            {item && "Opening changes recalculate past balances and estimates."}
          </small>
          <label className={labelClass}>
            Reorder level
            <Input
              required
              name="reorderLevel"
              onFocus={(e) => e.currentTarget.select()}
              inputMode="numeric"
              pattern="[0-9]+"
              defaultValue={item?.reorderLevel ?? 0}
            />
          </label>
          <label className={labelClass}>
            HSN/SAC (optional)
            <Input
              name="hsn"
              inputMode="numeric"
              placeholder="4, 6 or 8 digits"
              defaultValue={item?.hsn ?? ""}
            />
          </label>
          <label className={labelClass}>
            Default rate (₹)
            <Input
              required
              name="rate"
              onFocus={(e) => e.currentTarget.select()}
              inputMode="decimal"
              defaultValue={item ? rateText(item.rate) : "0.00"}
            />
          </label>
          <label className={labelClass}>
            GST (%)
            <Input
              required
              name="tax"
              onFocus={(e) => e.currentTarget.select()}
              inputMode="decimal"
              defaultValue={(item?.taxBps ?? 0) / 100}
            />
          </label>
          <small className="col-span-2">
            Use whole units. The default rate excludes GST. HSN/SAC applies when you select this
            item on a new line. Check the classification before issuing.
          </small>
          {error && (
            <p className="col-span-2 text-[13px]" role="alert">
              {error}
            </p>
          )}
          <div className="col-span-2 flex justify-end gap-2">
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={p.busy}>
              {p.busy ? "Saving…" : "Save item"}
            </Button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

function ValuationNote() {
  const [showMethod, setShowMethod] = useState(false);
  return (
    <div className="inv-method">
      <small>
        Management estimate only. This report leaves ledger postings and statutory P&amp;L
        unchanged.
      </small>
      <button className="ac-link" onClick={() => setShowMethod(true)}>
        How weighted moving average works
      </button>
      {showMethod && (
        <Modal title="How weighted moving average works" close={() => setShowMethod(false)} wide>
          <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
            <p>
              Issued purchases add the linked line cost before GST. Each sale removes its share of
              the stock value, rounded half up to the nearest paise. The displayed average is
              rounded separately. Same-day documents follow issue order. Drafts, voids and reversed
              notes are excluded.
            </p>
            <p>
              Purchases and sales are net of returns. Credit notes restore the original sale cost.
              Debit notes remove the returned purchase cost before GST. If that exceeds the
              remaining stock value, review the supplier return before relying on the estimate.
            </p>
            <p>
              A dash means unavailable. Edit the item to supply a missing opening cost. When stock
              runs out, the next receipt starts a new average. After a backorder, only surplus units
              are valued at the receipt’s average. The earlier sale cost stays unknown.
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}

function downloadValuation(report: ReturnType<typeof valuationReport>) {
  const url = URL.createObjectURL(
    new Blob([valuationCsv(report)], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "stock-valuation-" + report.asOf + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function Valuation({
  report,
  asOf,
  setAsOf,
  filtered,
  open,
}: {
  report: ReturnType<typeof valuationReport> | undefined;
  asOf: string;
  setAsOf: (date: string) => void;
  filtered: boolean;
  open: (id: string) => void;
}) {
  return (
    <>
      <div className="ac-row">
        <h2>Weighted moving average</h2>
        <div className="ac-tools">
          <label>
            As of
            <DateField
              type="date"
              unstyled
              required
              max="9999-12-31"
              value={asOf}
              onChange={(event) => setAsOf(event.target.value)}
            />
          </label>
          <Button
            variant="outline"
            disabled={!report?.rows.length}
            onClick={() => report && downloadValuation(report)}
          >
            <Download /> Export CSV
          </Button>
        </div>
      </div>
      {!report ? (
        <p role="alert">Choose a valid date to calculate the stock value.</p>
      ) : !report.rows.length ? (
        <div className="ac-empty">
          <Package />
          <h2>No matching items</h2>
        </div>
      ) : (
        <>
          <section className="ac-profile inv-summary" aria-label="Stock valuation summary">
            <div>
              {report.excluded ? "Known closing value" : "Closing value"}
              <strong>{amount(report.closing)}</strong>
              <p>
                {displayDate(asOf)} · {filtered ? "Matching items" : "All items"}
              </p>
            </div>
            <div>
              SKUs valued
              <strong>
                {report.rows.length - report.excluded} / {report.rows.length}
              </strong>
              <p>
                {report.excluded ? report.excluded + " excluded from value" : "All balances valued"}
              </p>
            </div>
            <div>
              SKUs to review
              <strong>{report.flagged}</strong>
              <p>{report.flagged ? "See flagged items below" : "No cost gaps or backorders"}</p>
            </div>
          </section>
          <ValuationNote />
          <div className="ac-grid inv-valuation" tabIndex={0}>
            <table aria-label="Stock quantities and values">
              <thead>
                <tr>
                  <th>Item / SKU</th>
                  <th className="ac-num">Opening</th>
                  <th className="ac-num">Net purchases</th>
                  <th className="ac-num">Net sales at cost</th>
                  <th className="ac-num">Avg. unit cost</th>
                  <th className="ac-num">Closing</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.item.id}>
                    <td>
                      <button className="ac-person" onClick={() => open(row.item.id)}>
                        <div>
                          {row.item.name}
                          <small>
                            {row.item.sku} · {row.item.unit}
                          </small>
                        </div>
                      </button>
                      {row.notes.map((note) => (
                        <span key={note} className="ac-tag inv-low">
                          {note}
                        </span>
                      ))}
                    </td>
                    <td className="ac-num">
                      {amount(row.openingValue)}
                      <small>Qty {quantity(row.opening)}</small>
                    </td>
                    <td className="ac-num">
                      {amount(row.purchases)}
                      <small>Qty {quantity(row.received)}</small>
                    </td>
                    <td className="ac-num">
                      {amount(row.saleCost)}
                      <small>Qty {quantity(row.sold)}</small>
                    </td>
                    <td className="ac-num">{amount(row.average)}</td>
                    <td className="ac-num">
                      <strong>{amount(row.value)}</strong>
                      <small className={row.onHand < 0n ? "text-loss" : undefined}>
                        Qty {quantity(row.onHand)}
                      </small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <small>Open an item to review movements or edit its opening cost.</small>
        </>
      )}
    </>
  );
}

function estimate(value: bigint | null) {
  return value === null ? <span className="inv-unavailable">Unavailable</span> : money(value);
}

function Reconciliation({
  p,
  balances,
  from,
  to,
  setFrom,
  setTo,
}: {
  p: ScreenProps;
  balances: ReturnType<typeof stockBalances>;
  from: string;
  to: string;
  setFrom: (value: string) => void;
  setTo: (value: string) => void;
}) {
  const [fromValid, setFromValid] = useState(true);
  const [toValid, setToValid] = useState(true);
  const valid = fromValid && toValid && !!to && from <= to;
  const report = useMemo(
    () => (valid ? inventoryReconciliation(p.books, { from, to }, balances) : null),
    [valid, p.books, from, to, balances],
  );
  return (
    <>
      <div className="ac-row">
        <h2>Inventory to profit &amp; loss</h2>
        <div className="ac-tools">
          <label>
            From
            <DateField
              value={from}
              onValidityChange={setFromValid}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To
            <DateField
              required
              value={to}
              onValidityChange={setToValid}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
      </div>
      {!report ? (
        <p role="alert">Enter a valid period. Leave From blank to include all earlier records.</p>
      ) : (
        <>
          <small>
            Management estimate only · All items ·{" "}
            {from ? displayDate(from) : "From opening balances"} through {displayDate(to)}. Values
            exclude GST and include active returns. No ledger entries or financial reports change.
          </small>
          <div className="inv-checks">
            <section className="ac-summary">
              <h2>Stock at moving average cost</h2>
              <dl>
                <div>
                  <dt>Opening inventory</dt>
                  <dd>{estimate(report.opening)}</dd>
                </div>
                <div>
                  <dt>Plus net stock purchases</dt>
                  <dd>{money(report.purchases)}</dd>
                </div>
                <div>
                  <dt>Less cost of sales</dt>
                  <dd>{estimate(report.costOfSales)}</dd>
                </div>
                <div>
                  <dt>Less closing inventory</dt>
                  <dd>{estimate(report.closing)}</dd>
                </div>
                <div>
                  <dt>Stock difference</dt>
                  <dd>{estimate(report.difference)}</dd>
                </div>
              </dl>
            </section>
            <section className="ac-summary">
              <h2>Purchases in profit &amp; loss</h2>
              <dl>
                <div>
                  <dt>Posted purchases</dt>
                  <dd>{money(report.posted)}</dd>
                </div>
                <div>
                  <dt>Less unlinked bill lines</dt>
                  <dd>{money(report.unlinked)}</dd>
                </div>
                <div>
                  <dt>Less net stock purchases</dt>
                  <dd>{money(report.purchases)}</dd>
                </div>
                <div>
                  <dt>Unexplained difference</dt>
                  <dd>{money(report.purchaseDifference)}</dd>
                </div>
              </dl>
            </section>
          </div>
          <section className="ac-summary">
            <h2>Effect of replacing stock purchases with cost of sales</h2>
            <dl>
              <div>
                <dt>Posted profit / loss</dt>
                <dd>{money(report.profit)}</dd>
              </div>
              <div>
                <dt>Stock adjustment</dt>
                <dd>{estimate(report.adjustment)}</dd>
              </div>
              <div>
                <dt>Estimated profit / loss</dt>
                <dd>{estimate(report.estimatedProfit)}</dd>
              </div>
            </dl>
          </section>
          {report.adjustment === null && (
            <p role="alert">
              Review flagged items ({report.issues}) and purchase mismatches ({report.mismatches})
              below. Missing costs, negative stock or differences prevent a reliable estimate.
            </p>
          )}
          {report.details.length > 0 && (
            <section className="inv-bills">
              <h2>Unlinked lines and purchase differences by bill ({report.details.length})</h2>
              <div className="ac-grid" tabIndex={0}>
                <table aria-label="Purchase reconciliation by bill">
                  <thead>
                    <tr>
                      <th>Purchase bill</th>
                      <th className="ac-num">Posted</th>
                      <th className="ac-num">Stock</th>
                      <th className="ac-num">Unlinked</th>
                      <th className="ac-num">Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.details.map((bill) => (
                      <tr key={bill.id}>
                        <td>
                          {bill.invoice ? (
                            <button
                              className="ac-link"
                              onClick={() => p.go({ page: "invoice", id: bill.id })}
                            >
                              {bill.invoice.number}
                            </button>
                          ) : (
                            "No issued bill"
                          )}
                        </td>
                        <td className="ac-num">{money(bill.posted)}</td>
                        <td className="ac-num">{money(bill.linked)}</td>
                        <td className="ac-num">{money(bill.unlinked)}</td>
                        <td className={"ac-num" + (bill.difference ? " text-loss" : "")}>
                          {money(bill.difference)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {report.rows.length === 0 ? (
            <small>No stock items yet. Unlinked purchases remain in posted costs.</small>
          ) : (
            <>
              <div className="ac-row">
                <h2>Stock by item</h2>
                <small>Open an item for its history through {displayDate(to)}.</small>
              </div>
              <div className="ac-grid inv-valuation" tabIndex={0}>
                <table aria-label="Inventory reconciliation by item">
                  <thead>
                    <tr>
                      <th>Item / SKU</th>
                      <th className="ac-num">Opening</th>
                      <th className="ac-num">Net purchases</th>
                      <th className="ac-num">Cost of sales</th>
                      <th className="ac-num">Closing</th>
                      <th className="ac-num">Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row) => (
                      <tr key={row.item.id}>
                        <td>
                          <button
                            className="ac-person"
                            onClick={() => p.go({ page: "inventory", id: row.item.id })}
                          >
                            <div>
                              {row.item.name}
                              <small>{row.item.sku}</small>
                            </div>
                          </button>
                          {row.issue && <span className="ac-tag inv-low">{row.issue}</span>}
                        </td>
                        <td className="ac-num">{estimate(row.opening)}</td>
                        <td className="ac-num">{money(row.purchases)}</td>
                        <td className="ac-num">{estimate(row.costOfSales)}</td>
                        <td className="ac-num">{estimate(row.closing)}</td>
                        <td className="ac-num">{estimate(row.difference)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

function StockStatus({ item, onHand }: { item: StockItem; onHand: bigint }) {
  if (onHand <= 0n)
    return <span className="ac-tag inv-out">{onHand < 0n ? "Negative" : "Out of stock"}</span>;
  if (onHand <= item.reorderLevel) return <span className="ac-tag inv-low">Low stock</span>;
  return <span className="ac-tag inv-ok">In stock</span>;
}

export function InventoryPage(p: ScreenProps) {
  const [editing, setEditing] = useState(p.route.page === "inventory" && !!p.route.create);
  const [warehouses, setWarehouses] = useState(false);
  const [barcodeMode, setBarcodeMode] = useState<"scan" | "labels" | null>(null);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"all" | "reorder" | "empty" | "valuation" | "reconciliation">(
    "all",
  );
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(today);
  const [asOf, setAsOf] = useState(today);
  const balances = useMemo(() => stockBalances(p.books), [p.books]);
  const valuation = view === "valuation";
  const reconciliation = view === "reconciliation";
  const report = useMemo(
    () =>
      valuation && /^\d{4}-\d\d-\d\d$/.test(asOf)
        ? valuationReport(balances.values(), asOf, search)
        : undefined,
    [asOf, balances, search, valuation],
  );
  const id = p.route.page === "inventory" ? p.route.id : undefined;
  const current = id ? balances.get(id) : undefined;
  const back = (
    <button className="ac-link" onClick={() => p.go({ page: "inventory" })}>
      <ArrowLeft size={15} />
      {valuation ? "Stock valuation" : reconciliation ? "Reconciliation" : "Inventory"}
    </button>
  );
  const editor = editing && (
    <ItemEditor
      p={p}
      item={current?.item}
      close={() => {
        setEditing(false);
        if (p.route.page === "inventory" && p.route.create) p.go({ page: "inventory" });
      }}
    />
  );
  if (id && !current)
    return (
      <div className="ac">
        {back}
        <p>Item not found in this company.</p>
      </div>
    );
  if (current) {
    const { item } = current;
    const cutoff = reconciliation ? to : report?.asOf;
    const { movements, row } = valueStock(current, cutoff);
    const { onHand } = row;
    return (
      <div className="ac inv">
        {back}
        <header className="ac-row">
          <div className="min-w-0">
            <h1>{item.name}</h1>
            <small>
              {item.sku} · Default rate {money(item.rate)} per {item.unit} · {item.taxBps / 100}%
              GST{item.hsn && " · HSN/SAC " + item.hsn}
            </small>
          </div>
          <button
            className="ac-btn"
            onClick={() => setEditing(true)}
            disabled={p.busy || !canPost(p.member)}
          >
            <Pencil size={15} />
            Edit item
          </button>
        </header>
        <section className="ac-profile">
          <div>
            On hand {cutoff && "· " + displayDate(cutoff)}
            <strong>
              {quantity(onHand)} {item.unit}
            </strong>
            <p>
              <StockStatus item={item} onHand={onHand} />
            </p>
          </div>
          <div>
            Opening quantity<strong>{quantity(item.openingQty)}</strong>
            <p>
              Opening unit cost ·{" "}
              {item.openingUnitCost === undefined ? "Unknown" : money(item.openingUnitCost)}
            </p>
          </div>
          <div>
            Estimated value<strong>{amount(row.value)}</strong>
            <p>Average unit cost · {amount(row.average)}</p>
          </div>
        </section>
        {row.notes.length > 0 && (
          <div className="ac-tools">
            {row.notes.map((note) => (
              <span key={note} className="ac-tag inv-low">
                {note}
              </span>
            ))}
          </div>
        )}
        <ValuationNote />
        <div className="ac-row">
          <h2>Stock movements</h2>
          <small>
            Quantities in {item.unit} · Reorder at {quantity(item.reorderLevel)}
          </small>
        </div>
        {movements.length ? (
          <div className="ac-grid" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Document</th>
                  <th>Contact</th>
                  <th className="ac-num">In</th>
                  <th className="ac-num">Out</th>
                  <th className="ac-num">Balance</th>
                  <th className="ac-num">Cost in / out</th>
                  <th className="ac-num">Stock value</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>—</td>
                  <td colSpan={4}>Opening quantity</td>
                  <td className="ac-num">{quantity(item.openingQty)}</td>
                  <td className="ac-num">—</td>
                  <td className="ac-num">{amount(row.openingValue)}</td>
                </tr>
                {movements.map(({ invoice, document, change, onHand: running, cost, value }) => (
                  <tr key={document.id}>
                    <td>{displayDate(document.date)}</td>
                    <td>
                      <button
                        className="ac-link"
                        onClick={() =>
                          p.go(
                            "invoiceId" in document
                              ? { page: "notes", id: document.id }
                              : "orderId" in invoice && typeof invoice.orderId === "string"
                                ? {
                                    page: invoice.kind === "sale" ? "quotations" : "orders",
                                    id: invoice.orderId,
                                  }
                                : { page: "invoice", id: invoice.id },
                          )
                        }
                      >
                        {document.number}
                      </button>
                      <small className="block">
                        {documentLabels[document.kind]}
                        {"invoiceId" in document && " · " + invoice.number}
                      </small>
                    </td>
                    <td>{invoice.party.name}</td>
                    <td className="ac-num text-gain">{change > 0n ? quantity(change) : "—"}</td>
                    <td className="ac-num text-loss">{change < 0n ? quantity(-change) : "—"}</td>
                    <td className="ac-num">{quantity(running)}</td>
                    <td className="ac-num">
                      {amount(change < 0n && cost !== null ? -cost : cost)}
                    </td>
                    <td className="ac-num">{amount(value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ac-empty">
            <Package />
            <h2>No stock movements{cutoff && " through " + displayDate(cutoff)}</h2>
            <p>Select this item on a sale or purchase and issue the document to update stock.</p>
          </div>
        )}
        {editor}
      </div>
    );
  }
  const all = Array.from(balances.values());
  const low = all.filter((row) => row.onHand <= row.item.reorderLevel);
  const query = search.trim().toLowerCase();
  const empty = all.filter((row) => row.onHand <= 0n);
  const rows = (view === "empty" ? empty : view === "reorder" ? low : all).filter(({ item }) =>
    stockMatches(item, query),
  );
  const matches = valuation ? report?.rows : rows;
  const single = query && matches?.length === 1 ? matches[0]?.item : undefined;
  return (
    <div className="ac inv">
      <header className="ac-row">
        <h1>Inventory</h1>
        <div className="ac-tools">
          <button className="ac-btn" onClick={() => setWarehouses(true)}>
            <Warehouse size={15} /> Warehouses
          </button>
          {all.length > 0 && (
            <>
              <button className="ac-btn" onClick={() => setBarcodeMode("scan")}>
                <ScanBarcode size={15} /> Scan item
              </button>
              <button className="ac-btn" onClick={() => setBarcodeMode("labels")}>
                <Barcode size={15} /> Barcode labels
              </button>
            </>
          )}
          {!valuation && !reconciliation && rows.length > 0 && (
            <LedgerExport
              name={
                view === "empty"
                  ? "inventory-empty"
                  : view === "reorder"
                    ? "inventory-reorder"
                    : "inventory"
              }
              rows={() => [
                [
                  "Item",
                  "SKU",
                  "HSN/SAC",
                  "Unit",
                  "On hand",
                  "Reorder at",
                  "Default rate (INR)",
                  "GST (%)",
                ],
                ...rows.map(({ item, onHand }) => [
                  item.name,
                  item.sku ?? "",
                  item.hsn ?? "",
                  item.unit,
                  String(onHand),
                  String(item.reorderLevel),
                  item.rate,
                  String(item.taxBps / 100),
                ]),
              ]}
            />
          )}
          <button
            className="ac-btn primary"
            onClick={() => setEditing(true)}
            disabled={p.busy || !canPost(p.member)}
          >
            <Plus size={15} />
            New item
          </button>
        </div>{" "}
      </header>
      {warehouses && <Warehouses p={p} rows={all} close={() => setWarehouses(false)} />}
      {barcodeMode && (
        <InventoryBarcodes
          mode={barcodeMode}
          items={all.map(({ item }) => item)}
          close={() => setBarcodeMode(null)}
          open={(id) => p.go({ page: "inventory", id })}
        />
      )}
      {all.length === 0 && !reconciliation ? (
        <div className="ac-empty">
          <Package />
          <h2>No stock items yet</h2>
          <p>
            Add an item with its opening quantity, then select it on sales and purchases to track
            stock.
          </p>
          {p.books.postings.some((line) => line.account === "Purchases") && (
            <button className="ac-btn" onClick={() => setView("reconciliation")}>
              Reconcile purchases
            </button>
          )}
        </div>
      ) : (
        <>
          {!valuation && !reconciliation && (
            <RegisterSummary
              label="Stock by availability"
              items={[
                {
                  label: "All items",
                  value: quantity(all.length),
                  icon: Package,
                  tone: "blue",
                  selected: view === "all",
                  action: () => {
                    setSearch("");
                    setView("all");
                  },
                },
                {
                  label: "To reorder",
                  value: quantity(low.length),
                  icon: PackageSearch,
                  tone: "amber",
                  selected: view === "reorder",
                  action: () => {
                    setSearch("");
                    setView("reorder");
                  },
                },
                {
                  label: "Zero or negative stock",
                  value: quantity(empty.length),
                  icon: PackageX,
                  tone: "purple",
                  selected: view === "empty",
                  action: () => {
                    setSearch("");
                    setView("empty");
                  },
                },
              ]}
            />
          )}
          <div className="ac-row">
            <div className="ac-tabs">
              <button aria-pressed={!valuation && !reconciliation} onClick={() => setView("all")}>
                Stock list
              </button>
              <button aria-pressed={valuation} onClick={() => setView("valuation")}>
                Stock valuation
              </button>
              <button aria-pressed={reconciliation} onClick={() => setView("reconciliation")}>
                Reconciliation
              </button>
            </div>
            {!reconciliation && query && matches && (
              <small role="status">
                {single ? "1 match · Enter to open" : matches.length + " matches"}
              </small>
            )}
            {!reconciliation && (
              <label className="ac-search">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Search name, SKU or HSN/SAC"
                  placeholder="Name, SKU or HSN/SAC"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (!e.nativeEvent.isComposing && e.key === "Enter" && single)
                      p.go({ page: "inventory", id: single.id });
                  }}
                />
              </label>
            )}
          </div>
          {reconciliation ? (
            <Reconciliation
              p={p}
              balances={balances}
              from={from}
              to={to}
              setFrom={setFrom}
              setTo={setTo}
            />
          ) : valuation ? (
            <Valuation
              asOf={asOf}
              setAsOf={setAsOf}
              report={report}
              filtered={!!query}
              open={(id) => p.go({ page: "inventory", id })}
            />
          ) : rows.length ? (
            <div className="ac-grid" tabIndex={0} data-register="inventory">
              <table>
                <thead>
                  <tr>
                    <th>Item / SKU / HSN/SAC</th>
                    <th className="ac-num">On hand</th>
                    <th>Status</th>
                    <th className="ac-num">Reorder at</th>
                    <th className="ac-num">Default rate</th>
                    <th className="ac-num">GST</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.item.id}>
                      <td>
                        <button
                          className="ac-person"
                          onClick={() => p.go({ page: "inventory", id: row.item.id })}
                        >
                          <div>
                            {row.item.name}
                            <small>
                              {row.item.sku}
                              {row.item.hsn && " · " + row.item.hsn}
                            </small>
                          </div>
                        </button>
                      </td>
                      <td className="ac-num">
                        {quantity(row.onHand)} <small>{row.item.unit}</small>
                      </td>
                      <td>
                        <StockStatus {...row} />
                      </td>
                      <td className="ac-num" data-label="Reorder at">
                        {quantity(row.item.reorderLevel)}
                      </td>
                      <td className="ac-num" data-label="Rate">
                        {money(row.item.rate)}
                      </td>
                      <td className="ac-num" data-label="GST">
                        {row.item.taxBps / 100}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ac-empty">
              <Package />
              <h2>
                {query
                  ? "No matching items"
                  : view === "empty"
                    ? "All items have positive stock"
                    : "No items to reorder"}
              </h2>
              <button
                className="ac-link"
                onClick={() => {
                  setSearch("");
                  setView("all");
                }}
              >
                Show all items
              </button>
            </div>
          )}
          {!valuation && !reconciliation && (
            <small>Open an item to see issued purchases, sales and active return notes.</small>
          )}
        </>
      )}
      {editor}
    </div>
  );
}
