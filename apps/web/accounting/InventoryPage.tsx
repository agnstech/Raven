import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Package, Pencil, Plus, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { displayDate, money, type ScreenProps } from "./books.ts";
import { Modal, labelClass } from "./Common.tsx";
import {
  decimal,
  rateText,
  stockBalances,
  stockHistory,
  usesStockItem,
  type StockItem,
} from "./inventory.ts";
import "./accounts.css";
import "./inventory.css";

const quantity = (value: number | bigint) => value.toLocaleString("en-IN");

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
            Use whole units. The rate excludes GST.{" "}
            {item && "Changing the opening quantity recalculates all stock balances for this item."}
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

function StockStatus({ item, onHand }: { item: StockItem; onHand: bigint }) {
  if (onHand <= 0n)
    return <span className="ac-tag inv-out">{onHand < 0n ? "Negative" : "Out of stock"}</span>;
  if (onHand <= item.reorderLevel) return <span className="ac-tag inv-low">Low stock</span>;
  return <span className="ac-tag inv-ok">In stock</span>;
}

export function InventoryPage(p: ScreenProps) {
  const [editing, setEditing] = useState(p.route.page === "inventory" && !!p.route.create);
  const [search, setSearch] = useState("");
  const [reorder, setReorder] = useState(false);
  const balances = useMemo(() => stockBalances(p.books), [p.books]);
  const id = p.route.page === "inventory" ? p.route.id : undefined;
  const current = id ? balances.get(id) : undefined;
  const back = (
    <button className="ac-link" onClick={() => p.go({ page: "inventory" })}>
      <ArrowLeft size={15} />
      Inventory
    </button>
  );
  const editor = editing && (
    <ItemEditor p={p} item={current?.item} close={() => setEditing(false)} />
  );
  if (id && !current)
    return (
      <div className="ac">
        {back}
        <p>Item not found in this company.</p>
      </div>
    );
  if (current) {
    const { item, onHand } = current;
    const movements = stockHistory(current);
    return (
      <div className="ac inv">
        {back}
        <header className="ac-row">
          <div className="min-w-0">
            <h1>{item.name}</h1>
            <small>
              {item.sku} · {money(item.rate)} per {item.unit} · {item.taxBps / 100}% GST
            </small>
          </div>
          <button className="ac-btn" onClick={() => setEditing(true)} disabled={p.busy}>
            <Pencil size={15} />
            Edit item
          </button>
        </header>
        <section className="ac-profile">
          <div>
            On hand
            <strong>
              {quantity(onHand)} {item.unit}
            </strong>
            <p>
              <StockStatus {...current} />
            </p>
          </div>
          <div>
            Opening quantity<strong>{quantity(item.openingQty)}</strong>
          </div>
          <div>
            Reorder level<strong>{quantity(item.reorderLevel)}</strong>
          </div>
        </section>
        <div className="ac-row">
          <h2>Stock movements</h2>
          <small>Quantities in {item.unit}</small>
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
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>—</td>
                  <td colSpan={4}>Opening quantity</td>
                  <td className="ac-num">{quantity(item.openingQty)}</td>
                </tr>
                {movements.map(({ invoice, change, onHand: running }) => (
                  <tr key={invoice.id}>
                    <td>{displayDate(invoice.date)}</td>
                    <td>
                      <button
                        className="ac-link"
                        onClick={() => p.go({ page: "invoice", id: invoice.id })}
                      >
                        {invoice.number}
                      </button>
                      <small className="block">
                        {invoice.kind === "sale" ? "Sale" : "Purchase"}
                      </small>
                    </td>
                    <td>{invoice.party.name}</td>
                    <td className="ac-num text-gain">{change > 0n ? quantity(change) : "—"}</td>
                    <td className="ac-num text-loss">{change < 0n ? quantity(-change) : "—"}</td>
                    <td className="ac-num">{quantity(running)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ac-empty">
            <Package />
            <h2>No stock movements</h2>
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
  const rows = (reorder ? low : all).filter(({ item }) =>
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
              <button aria-pressed={!reorder} onClick={() => setReorder(false)}>
                All items · {all.length}
              </button>
              <button aria-pressed={reorder} onClick={() => setReorder(true)}>
                To reorder · {low.length}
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
          {rows.length ? (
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
                  setReorder(false);
                }}
              >
                Show all items
              </button>
            </div>
          )}
          <small>
            Open an item to see movements. Only issued purchases and sales change stock.
          </small>
        </>
      )}
      {editor}
    </div>
  );
}
