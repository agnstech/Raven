import { useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Modal } from "./Common";
import { Input } from "~/components/ui/input";
import { Button } from "~/components/ui/button";
import { displayDate, type ScreenProps } from "./books";
import { remaining, type Order, type Fulfillment } from "./fulfillment";
import { canPost } from "./members";
import "./fulfillment.css";

export function FulfillmentPanel({ p, order }: { p: ScreenProps; order: Order }) {
  const [cancel, ask] = useState<Fulfillment>();
  const [reason, reasonFor] = useState("");
  const [print, setPrint] = useState<Fulfillment>();
  const [error, setError] = useState("");
  const sale = "validUntil" in order;
  const kind = sale ? "sale" : "purchase";
  const title = sale ? "Delivery challan" : "Goods receipt";
  const number = sale ? order.salesOrder?.number : order.number;
  const disabled = p.busy || !canPost(p.member);
  function form(movement?: Fulfillment) {
    const left = remaining(order, p.books.invoices, movement);
    const action = movement
      ? sale
        ? "Create invoice draft"
        : "Create bill draft"
      : sale
        ? "Record delivery"
        : "Receive goods";
    if (!left.some(Boolean))
      return (
        <p>
          {movement
            ? "Fully allocated to drafts or issued documents."
            : sale
              ? "Fully delivered."
              : "Fully received."}
        </p>
      );
    async function submit(form: HTMLFormElement) {
      const data = new FormData(form);
      const quantities = left.map((_, i) => Number(data.get(String(i))));
      setError("");
      try {
        const next = await p.save(
          movement
            ? { type: "billFulfillment", kind, id: order.id, movementId: movement.id, quantities }
            : { type: "recordFulfillment", kind, id: order.id, quantities },
        );
        if (movement) {
          const draft = next.invoices.find(
            (i) =>
              i.fulfillment?.movementId === movement.id &&
              !p.books.invoices.some((old) => old.id === i.id),
          );
          if (draft) p.go({ page: "invoice", id: draft.id });
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Unable to save.");
      }
    }
    return (
      <details>
        <summary>{action}</summary>
        <form
          key={left.join(",")}
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          <p>
            Enter quantities for this {movement ? "draft" : sale ? "delivery" : "receipt"}. Leave
            unused lines blank.
          </p>
          {left.map(
            (max, i) =>
              max > 0 && (
                <label key={order.id + ":" + String(i + 1)}>
                  <span>
                    {i + 1}. {order.items[i]!.description} · {max} {order.items[i]!.unit} remaining
                  </span>
                  <input
                    type="number"
                    name={String(i)}
                    min={0}
                    step={1}
                    max={max}
                    placeholder="0"
                    disabled={disabled}
                  />
                </label>
              ),
          )}
          {!movement && <p>Recording changes stock immediately. Check quantities before saving.</p>}
          <Button type="submit" disabled={disabled}>
            {action}
          </Button>
        </form>
      </details>
    );
  }
  return (
    <section className="fulfillment">
      <h2>
        {sale ? "Sales order " + number : "Goods receipts"}{" "}
        {sale && order.salesOrder && " · " + displayDate(order.salesOrder.date)}
      </h2>
      {error && <p role="alert">{error}</p>}
      {form()}
      {order.fulfillments?.map((m) =>
        m.status === "void" ? (
          <article key={m.id}>
            <strong>{m.number} · Cancelled</strong>
            <p>{m.voidReason}</p>
          </article>
        ) : (
          <article key={m.id}>
            <div className="ac-tools">
              <strong>
                {m.number} · {displayDate(m.date)}
              </strong>
              <Button
                variant="outline"
                onClick={() => {
                  flushSync(() => setPrint(m));
                  try {
                    window.print();
                  } finally {
                    setPrint(undefined);
                  }
                }}
              >
                Print {title.toLowerCase()}
              </Button>
            </div>
            <p>
              {m.items
                .map((i) => i.description + " × " + i.quantity + " " + (i.unit ?? ""))
                .join(" · ")}
            </p>
            {p.books.invoices
              .filter((i) => i.fulfillment?.movementId === m.id)
              .map((i) => (
                <Button
                  key={i.id}
                  variant="outline"
                  onClick={() => p.go({ page: "invoice", id: i.id })}
                >
                  {i.number || "Draft"} · {i.status} ·{" "}
                  {i.items.map((line) => line.quantity + " " + line.description).join(", ")}
                </Button>
              ))}
            {form(m)}
            {!p.member &&
              m.date > (p.books.company.lockedThrough ?? "") &&
              !p.books.invoices.some(
                (d) => d.status !== "void" && d.fulfillment?.movementId === m.id,
              ) && (
                <Button
                  variant="ghost-muted"
                  disabled={disabled}
                  onClick={() => {
                    ask(m);
                    reasonFor("");
                    setError("");
                  }}
                >
                  Cancel {sale ? "delivery" : "receipt"}
                </Button>
              )}
          </article>
        ),
      )}
      {cancel && (
        <Modal title={"Cancel " + cancel.number + "?"} close={() => ask(undefined)}>
          <form
            className="grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!reason.trim() || disabled) return;
              try {
                await p.save({
                  type: "voidFulfillment",
                  id: order.id,
                  kind,
                  movementId: cancel.id,
                  reason: reason.trim(),
                });
                ask(undefined);
                setError("");
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not cancel movement.");
              }
            }}
          >
            <p>
              Only cancel an incorrect record. This reverses the stock movement on{" "}
              {displayDate(cancel.date)} and restores the order quantities. Use a return for goods
              actually sent back.
            </p>
            <label>
              Reason
              <Input
                required
                maxLength={300}
                value={reason}
                onChange={(e) => reasonFor(e.target.value)}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="ac-tools">
              <Button type="button" variant="outline" onClick={() => ask(undefined)}>
                Keep record
              </Button>
              <Button
                type="submit"
                variant="destructive-outline"
                disabled={disabled || !reason.trim()}
              >
                Reverse stock movement
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {print &&
        createPortal(
          <div className="qt-print fulfillment-print">
            <article className="qt-sheet">
              <h2>
                {title} · {print.number}
              </h2>
              <p>
                {displayDate(print.date)} · Order {number}
              </p>
              <strong>{print.company.name}</strong>
              <p>
                {print.company.address} {print.company.taxId}
              </p>
              <strong>
                {sale ? "Customer" : "Supplier"} · {print.party.name}
              </strong>
              <p>
                {print.party.address} {print.party.taxId}
              </p>
              {print.shipTo && <p>Deliver to {print.shipTo}</p>}
              <table>
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>HSN</th>
                    <th>Quantity</th>
                    <th>Unit</th>
                  </tr>
                </thead>
                <tbody>
                  {print.items.map((line, i) => (
                    <tr key={print.id + ":" + String(i + 1)}>
                      <td>{line.description}</td>
                      <td>{line.hsn}</td>
                      <td>{line.quantity}</td>
                      <td>{line.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>Movement record only · No tax invoice issued by this document.</p>
              <footer>Dispatched by ____________________ Received by ____________________</footer>
            </article>
          </div>,
          document.body,
        )}
    </section>
  );
}
