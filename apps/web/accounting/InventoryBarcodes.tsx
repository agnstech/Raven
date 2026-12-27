import { useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Modal } from "./Common.tsx";
import { stockMatches, type StockItem } from "./inventory.ts";
import { code128, labelError, skuIndex } from "./inventoryBarcode.ts";

function Label({ item }: { item: StockItem }) {
  const { path, modules } = code128(item.sku);
  return (
    <div className="inv-sticker">
      <strong>{item.name}</strong>
      <svg
        aria-label={item.sku}
        viewBox={`0 0 ${modules} 50`}
        preserveAspectRatio="none"
        width={`${modules * 0.254}mm`}
        height="12.7mm"
      >
        <path d={path} fill="black" />
      </svg>
      <span>{item.sku}</span>
    </div>
  );
}

export function InventoryBarcodes({
  items,
  mode,
  close,
  open,
}: {
  items: StockItem[];
  mode: "scan" | "labels";
  close: () => void;
  open: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [counts, setCounts] = useState<Record<string, string>>({});
  const index = skuIndex(items);
  if (mode === "scan")
    return (
      <Modal title="Scan item" close={close}>
        <form
          className="inv-codes"
          onSubmit={(event) => {
            event.preventDefault();
            const input = event.currentTarget.querySelector("input")!;
            const key = input.value.trim().toLowerCase();
            const id = index.get(key);
            if (id) {
              close();
              open(id);
              return;
            }
            setError(
              !key
                ? "Scan or enter an SKU."
                : id === null
                  ? "Duplicate SKU. Assign unique codes before scanning."
                  : "No item has this SKU.",
            );
            input.focus();
            input.select();
          }}
        >
          <label>
            Scan or type the exact SKU, then press Enter.
            <Input autoComplete="off" onChange={() => setError("")} />
          </label>
          {error && <p role="alert">{error}</p>}
          <Button type="submit">Open item</Button>
        </form>
      </Modal>
    );

  const selected = items.filter((item) => counts[item.id] && counts[item.id] !== "0");
  const total = selected.reduce((sum, item) => sum + Number(counts[item.id]), 0);
  const invalid = selected.some(
    (item) =>
      labelError(item.sku, index) ||
      !Number.isSafeInteger(Number(counts[item.id])) ||
      Number(counts[item.id]) < 1,
  );
  const ready = !invalid && total > 0 && total <= 500;
  const matches = items.filter((item) => stockMatches(item, query.trim().toLowerCase()));
  return (
    <Modal title="Barcode labels" wide close={close}>
      <div className="inv-codes">
        <p>
          Enter copies per SKU. Print on A4 at 100% scale with headers and footers off. Each Code
          128 label is 90 × 30 mm.
        </p>
        <Input
          type="search"
          aria-label="Find items for labels"
          placeholder="Name, SKU or HSN/SAC"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="inv-code-list">
          {!matches.length && <p>No matching items</p>}
          {matches.map((item) => {
            const issue = labelError(item.sku, index);
            return (
              <label key={item.id}>
                <span>
                  {item.name} · {item.sku}
                  <small>{issue}</small>
                </span>
                <Input
                  aria-label={`Copies for ${item.name} ${item.sku}`}
                  type="number"
                  min="0"
                  max="500"
                  step="1"
                  placeholder="0"
                  disabled={!!issue}
                  value={counts[item.id] ?? ""}
                  onChange={(event) => setCounts({ ...counts, [item.id]: event.target.value })}
                />
              </label>
            );
          })}
        </div>
        {invalid || total > 500 ? (
          <p role="alert">Use whole numbers from 0 to 500, with at most 500 labels in total.</p>
        ) : (
          <p role="status">
            {total} labels across {selected.length} items, including hidden selections
          </p>
        )}
        <div className="ac-tools">
          <Button variant="outline" onClick={() => setCounts({})}>
            Clear quantities
          </Button>
          <Button disabled={!ready} onClick={() => window.print()}>
            Print labels
          </Button>
        </div>
      </div>
      {ready &&
        createPortal(
          <div className="inv-sheet">
            {selected.flatMap((item) =>
              Array.from({ length: Number(counts[item.id]) }, (_, i) => (
                <Label key={item.id + "-" + i} item={item} />
              )),
            )}
          </div>,
          document.body,
        )}
    </Modal>
  );
}
