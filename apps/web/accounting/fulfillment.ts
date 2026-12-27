import type { Invoice } from "./books.ts";
import type { PurchaseOrder } from "./purchaseOrders.ts";
import type { Quotation } from "./quotations.ts";

export type Order = Quotation | PurchaseOrder;
export type Fulfillment = Invoice & { orderId: string; quantities: number[]; voidReason?: string };
export type FulfillmentCommand =
  | {
      type: "voidFulfillment";
      id: string;
      kind: Invoice["kind"];
      movementId: string;
      reason: string;
    }
  | { type: "startSalesOrder"; id: string }
  | { type: "recordFulfillment"; id: string; kind: Invoice["kind"]; quantities: number[] }
  | {
      type: "billFulfillment";
      id: string;
      kind: Invoice["kind"];
      movementId: string;
      quantities: number[];
    };

export function remaining(order: Order, invoices: Invoice[], movement?: Fulfillment) {
  const left = movement ? [...movement.quantities] : order.items.map((i) => i.quantity);
  const subtract = (values: number[]) =>
    values.forEach((n, i) => {
      left[i] = left[i]! - n;
    });
  if (movement) {
    for (const bill of invoices)
      if (bill.status !== "void" && bill.fulfillment?.movementId === movement.id)
        subtract(bill.fulfillment.quantities);
  } else
    for (const entry of order.fulfillments ?? [])
      if (entry.status !== "void") subtract(entry.quantities);
  return left;
}
