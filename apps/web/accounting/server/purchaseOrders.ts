import * as NodeCrypto from "node:crypto";
import type { DocumentInput, Invoice } from "../books.ts";
import type { PurchaseOrder, PurchaseOrderCommand, PurchaseOrderInput } from "../purchaseOrders.ts";
import { Problem } from "./ledger.ts";

type Fields = Omit<DocumentInput, "kind" | "dueDate"> &
  Pick<Invoice, "company" | "party" | "subtotal" | "tax" | "total">;

interface Context {
  previous: PurchaseOrder | undefined;
  documentFields: (input: PurchaseOrderInput, kind: "purchase") => Fields;
  date: (value: string) => string;
  field: (value: string, max: number) => string;
  nextNumber: () => string;
  when: string;
}

export function applyPurchaseOrder(
  command: PurchaseOrderCommand,
  { previous, documentFields, date, field, nextNumber, when }: Context,
): { order: PurchaseOrder; draft?: Invoice } {
  if (command.type === "saveOrder") {
    if (previous && previous.status !== "draft")
      throw new Problem("Only draft purchase orders can be edited.");
    const input = command.order;
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Problem("Invalid purchase order.");
    if (input.taxMode === undefined) throw new Problem("Choose a tax mode.");
    const fields = documentFields(input, "purchase");
    if (fields.total <= 0) throw new Problem("Purchase order total must be positive.");
    if (input.expectedDate !== "" && date(input.expectedDate) < fields.date)
      throw new Problem("Expected delivery cannot precede the order date.");
    const terms = field(input.terms, 4000);
    return {
      order: {
        ...fields,
        taxMode: input.taxMode,
        expectedDate: input.expectedDate,
        terms,
        id: previous?.id ?? NodeCrypto.randomUUID(),
        number: previous?.number ?? nextNumber(),
        status: "draft",
      },
    };
  }

  if (!previous) throw new Problem("Purchase order not found.", 404);
  if (previous.fulfillments?.length)
    throw new Problem("Bill received goods from the receipt register.");
  if (previous.invoiceId || previous.status === "converted")
    throw new Problem("This purchase order already has a linked bill.");
  if (previous.status === "cancelled") throw new Problem("This purchase order was cancelled.");
  if (command.type === "cancelOrder") return { order: { ...previous, status: "cancelled" } };
  if (previous.date > when) throw new Problem("The order date is in the future.");
  if (command.type === "confirmOrder") {
    if (previous.status !== "draft") throw new Problem("Only draft orders can be confirmed.");
    documentFields(previous, "purchase");
    return { order: { ...previous, status: "confirmed" } };
  }

  if (previous.status !== "confirmed") throw new Problem("Confirm the order before converting it.");
  const draft: Invoice = {
    ...documentFields(previous, "purchase"),
    id: NodeCrypto.randomUUID(),
    purchaseOrderId: previous.id,
    kind: "purchase",
    number: "",
    status: "draft",
    paid: 0,
    date: when,
    dueDate: when,
    reference: "",
  };
  return { order: { ...previous, status: "converted", invoiceId: draft.id }, draft };
}
