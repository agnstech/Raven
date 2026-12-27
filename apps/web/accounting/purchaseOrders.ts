import type { Company, DocumentInput, Party } from "./books.ts";

export interface PurchaseOrderInput extends Omit<DocumentInput, "kind" | "dueDate"> {
  expectedDate: string;
  taxMode: NonNullable<DocumentInput["taxMode"]>;
  terms: string;
}

export interface PurchaseOrder extends PurchaseOrderInput {
  id: string;
  number: string;
  company: Company;
  party: Party;
  subtotal: number;
  tax: number;
  total: number;
  status: "draft" | "confirmed" | "cancelled" | "converted";
  fulfillments?: import("./fulfillment.ts").Fulfillment[];
  invoiceId?: string;
}

export type PurchaseOrderCommand =
  | { type: "saveOrder"; id?: string; order: PurchaseOrderInput }
  | { type: "confirmOrder"; id: string }
  | { type: "cancelOrder"; id: string }
  | { type: "convertOrder"; id: string };
