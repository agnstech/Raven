import { DateField } from "./DateField";
import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Download, Package, Pencil, Plus, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { displayDate, today, type ScreenProps } from "./books.ts";
import { formatPaise as money } from "./financialStatements.ts";
import { valuationCsv, valuationReport, valueStock } from "./costing.ts";
import { Modal, labelClass } from "./Common.tsx";
import { decimal, rateText, stockBalances, usesStockItem, type StockItem } from "./inventory.ts";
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
      <form onSubmit={submit}>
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
              inputMode="numeric"
              pattern="[0-9]+"
              defaultValue={item?.openingQty ?? 0}
            />
          </label>
          <label className={labelClass}>
            Opening unit cost (₹)
            <Input
              name="openingUnitCost"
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
          <label className={labelClass + " col-span-2"}>
            Reorder level
            <Input
              required
              name="reorderLevel"
              inputMode="numeric"
              pattern="[0-9]+"
              defaultValue={item?.reorderLevel ?? 0}
            />
          </label>
          <label className={labelClass}>
            Default rate (₹)
            <Input
              required
              name="rate"
              inputMode="decimal"
              defaultValue={item ? rateText(item.rate) : "0.00"}
            />
          </label>
          <label className={labelClass}>
            GST (%)
            <Input
              required
              name="tax"
              inputMode="decimal"
              defaultValue={(item?.taxBps ?? 0) / 100}
            />
          </label>
          <small className="col-span-2">
            Use whole units. The default document rate excludes GST and is never used as opening
            cost.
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
  return (
    <div className="inv-method">
      <small>
        Management estimate only. This report leaves ledger postings and statutory P&amp;L
        unchanged.
      </small>
      <details>
        <summary>How weighted moving average works</summary>
        <p>
          Issued purchases add the linked line cost before GST. Each sale removes its share of the
          stock value, rounded half up to the nearest paise. The displayed average is rounded
          separately. Same-day documents follow issue order. Drafts, voids and reversed notes are
          excluded.
        </p>
        <p>
          Purchases and sales are net of returns. Credit notes restore the original sale cost. Debit
          notes remove the returned purchase cost before GST. If that exceeds the remaining stock
          value, review the supplier return before relying on the estimate.
        </p>
        <p>
          A dash means unavailable. Edit the item to supply a missing opening cost. When stock runs
          out, the next receipt starts a new average. After a backorder, only surplus units are
          valued at the receipt’s average. The earlier sale cost stays unknown.
        </p>
      </details>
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

function StockStatus({ item, onHand }: { item: StockItem; onHand: bigint }) {
  if (onHand <= 0n)
    return <span className="ac-tag inv-out">{onHand < 0n ? "Negative" : "Out of stock"}</span>;
  if (onHand <= item.reorderLevel) return <span className="ac-tag inv-low">Low stock</span>;
  return <span className="ac-tag inv-ok">In stock</span>;
}

export function InventoryPage(p: ScreenProps) {
  const [editing, setEditing] = useState(p.route.page === "inventory" && !!p.route.create);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"all" | "reorder" | "valuation">("all");
  const [asOf, setAsOf] = useState(today);
  const balances = useMemo(() => stockBalances(p.books), [p.books]);
  const valuation = view === "valuation";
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
      {valuation ? "Stock valuation" : "Inventory"}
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
    const { movements, row } = valueStock(current, report?.asOf);
    const { onHand } = row;
    return (
      <div className="ac inv">
        {back}
        <header className="ac-row">
          <div className="min-w-0">
            <h1>{item.name}</h1>
            <small>
              {item.sku} · Default rate {money(item.rate)} per {item.unit} · {item.taxBps / 100}%
              GST
            </small>
          </div>
          <button className="ac-btn" onClick={() => setEditing(true)} disabled={p.busy}>
            <Pencil size={15} />
            Edit item
          </button>
        </header>
        <section className="ac-profile">
          <div>
            On hand {report && "· " + displayDate(report.asOf)}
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
            <h2>No stock movements{report && " through " + displayDate(report.asOf)}</h2>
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
  const rows = (view === "reorder" ? low : all).filter(({ item }) =>
    (item.sku + " " + item.name).toLowerCase().includes(query),
  );
  return (
    <div className="ac inv">
      <header className="ac-row">
        <h1>Inventory</h1>
        <button className="ac-btn primary" onClick={() => setEditing(true)} disabled={p.busy}>
          <Plus size={15} />
          New item
        </button>
      </header>
      {all.length === 0 ? (
        <div className="ac-empty">
          <Package />
          <h2>No stock items yet</h2>
          <p>
            Add an item with its opening quantity, then select it on sales and purchases to track
            stock.
          </p>
        </div>
      ) : (
        <>
          <div className="ac-row">
            <div className="ac-tabs">
              <button aria-pressed={view === "all"} onClick={() => setView("all")}>
                All items · {all.length}
              </button>
              <button aria-pressed={view === "reorder"} onClick={() => setView("reorder")}>
                To reorder · {low.length}
              </button>
              <button aria-pressed={valuation} onClick={() => setView("valuation")}>
                Stock valuation
              </button>
            </div>
            <label className="ac-search">
              <Search size={16} />
              <input
                type="search"
                aria-label="Search name or SKU"
                placeholder="Search name or SKU"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          </div>
          {valuation ? (
            <Valuation
              asOf={asOf}
              setAsOf={setAsOf}
              report={report}
              filtered={!!query}
              open={(id) => p.go({ page: "inventory", id })}
            />
          ) : rows.length ? (
            <div className="ac-grid" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>Item / SKU</th>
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
                            <small>{row.item.sku}</small>
                          </div>
                        </button>
                      </td>
                      <td className="ac-num">
                        {quantity(row.onHand)} <small>{row.item.unit}</small>
                      </td>
                      <td>
                        <StockStatus {...row} />
                      </td>
                      <td className="ac-num">{quantity(row.item.reorderLevel)}</td>
                      <td className="ac-num">{money(row.item.rate)}</td>
                      <td className="ac-num">{row.item.taxBps / 100}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ac-empty">
              <Package />
              <h2>{query ? "No matching items" : "No items to reorder"}</h2>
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
          {!valuation && (
            <small>Open an item to see issued purchases, sales and active return notes.</small>
          )}
        </>
      )}
      {editor}
    </div>
  );
}
