import { useState } from "react";
import { Modal } from "./Common.tsx";
import { today, type ScreenProps, type Command } from "./books.ts";
import { mainQuantity, type StockBalance } from "./inventory.ts";
import { canPost } from "./members.ts";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

export function Warehouses({
  p,
  rows,
  close,
}: {
  p: ScreenProps;
  rows: StockBalance[];
  close: () => void;
}) {
  const [itemId, choose] = useState(rows[0]?.item.id ?? "");
  const [source, setSource] = useState("main");
  const [edit, setEdit] = useState("");
  const [version, reset] = useState(0);
  const [error, setError] = useState("");
  const warehouses = p.books.warehouses ?? [];
  const locations = [{ id: "main", name: "Main" }, ...warehouses];
  const row = rows.find((r) => r.item.id === itemId) ?? rows[0];
  const lots = row?.item.lots ?? [];
  const lot = lots.find((l) => l.id === source);
  const writable = canPost(p.member);
  const date = today();
  async function save(command: Command) {
    if (p.busy) return;
    setError("");
    try {
      await p.save(command);
      reset((v) => v + 1);
      setSource("main");
      setEdit("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save stock.");
    }
  }
  const options = locations.map((w) => (
    <option key={w.id} value={w.id}>
      {w.name}
    </option>
  ));
  return (
    <Modal title="Warehouses & tracking" wide close={close}>
      <div className="inv-codes">
        {writable && (
          <form
            className="inv-locations"
            key={edit + version}
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const name = String(new FormData(form).get("name"));
              void save({ type: "saveWarehouse", ...(edit ? { id: edit } : {}), name });
            }}
          >
            <select
              aria-label="Manage warehouse"
              value={edit}
              onChange={(e) => setEdit(e.target.value)}
            >
              <option value="">New warehouse</option>
              {options.slice(1)}
            </select>
            <Input
              name="name"
              required
              maxLength={80}
              aria-label="Warehouse name"
              placeholder="Warehouse name"
              defaultValue={warehouses.find((w) => w.id === edit)?.name ?? ""}
            />
            <Button disabled={p.busy} type="submit">
              {edit ? "Rename" : "Add"}
            </Button>
          </form>
        )}
        <p>
          Invoices and receipts affect unassigned Main stock. Release tracked units to Main when
          they leave inventory. Transfers keep total stock unchanged.
        </p>
        {row && (
          <>
            <select
              aria-label="Stock item"
              value={row.item.id}
              onChange={(e) => {
                choose(e.target.value);
                setSource("main");
                setError("");
              }}
            >
              {rows.map((r) => (
                <option key={r.item.id} value={r.item.id}>
                  {r.item.sku} · {r.item.name}
                </option>
              ))}
            </select>
            <strong>
              {String(row.onHand)} {row.item.unit} total · {String(mainQuantity(row))} unassigned in
              Main
            </strong>
            {mainQuantity(row) < 0n && (
              <p role="alert">
                Main is short. Release tracked stock or check the underlying documents.
              </p>
            )}
            <div className="inv-code-list">
              {lots.map((l) => (
                <p key={l.id}>
                  {locations.find((w) => w.id === l.warehouse)?.name} · {l.quantity} {row.item.unit}{" "}
                  {l.batch && " · Batch " + l.batch} {l.serial && " · Serial " + l.serial}{" "}
                  {l.expiry && (
                    <strong role={l.expiry < date ? "alert" : undefined}>
                      {l.expiry < date ? "Expired " : "Expires "}
                      {l.expiry}
                    </strong>
                  )}
                </p>
              ))}
            </div>
            {writable && (
              <form
                className="inv-codes"
                key={row.item.id + source + version}
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const field = (name: string) => String(data.get(name) ?? "").trim();
                  const release = field("destination") === "release";
                  void save({
                    type: "transferStock",
                    itemId: row.item.id,
                    source,
                    destination: release ? "main" : field("destination"),
                    release,
                    quantity: Number(field("quantity")),
                    batch: release ? "" : (lot?.batch ?? field("batch")),
                    serial: release ? "" : (lot?.serial ?? field("serial")),
                    expiry: release ? "" : (lot?.expiry ?? field("expiry")),
                  });
                }}
              >
                <label>
                  From
                  <select value={source} onChange={(e) => setSource(e.target.value)}>
                    <option value="main">Main · unassigned</option>
                    {lots.map((l) => (
                      <option key={l.id} value={l.id}>
                        {[
                          locations.find((w) => w.id === l.warehouse)?.name,
                          l.quantity,
                          l.batch,
                          l.serial,
                          l.expiry,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  To
                  <select name="destination" required defaultValue="">
                    <option value="" disabled>
                      Choose destination
                    </option>
                    {lot && <option value="release">Release to Main · remove tracking</option>}
                    {options.filter((o) => o.key !== lot?.warehouse)}
                  </select>
                </label>
                <label>
                  Quantity ({row.item.unit})
                  <Input type="number" name="quantity" min="1" step="1" required defaultValue="1" />
                </label>
                {!lot && (
                  <div className="inv-locations">
                    <label>
                      Batch
                      <Input name="batch" maxLength={64} />
                    </label>
                    <label>
                      Serial (one unit)
                      <Input name="serial" maxLength={64} />
                    </label>
                    <label>
                      Expiry
                      <Input name="expiry" type="date" />
                    </label>
                  </div>
                )}
                <Button disabled={p.busy} type="submit">
                  Move or assign stock
                </Button>
              </form>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
