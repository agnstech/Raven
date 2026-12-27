import type { FulfillmentCommand, Order } from "../fulfillment.ts";
import { remaining } from "../fulfillment.ts";
import type { Invoice } from "../books.ts";
import { Problem } from "./ledger.ts";

export function fulfillmentLines(
  order: Order,
  command: Exclude<FulfillmentCommand, { type: "startSalesOrder" | "voidFulfillment" }>,
  invoices: Invoice[],
) {
  const movement =
    command.type === "billFulfillment"
      ? order.fulfillments?.find((m) => m.id === command.movementId && m.status === "issued")
      : undefined;
  if (command.type === "billFulfillment" && !movement)
    throw new Problem("Choose a delivery or receipt from this order.");
  const left = remaining(order, invoices, movement);
  const q = command.quantities;
  if (
    !Array.isArray(q) ||
    q.length !== left.length ||
    !q.some((n) => n > 0) ||
    left.some((max, i) => !Number.isSafeInteger(q[i]) || q[i]! < 0 || q[i]! > max)
  )
    throw new Problem("Enter whole quantities within the remaining order or delivery.");
  return order.items.flatMap((item, i) => (q[i] ? [{ ...item, quantity: q[i]! }] : []));
}
