import { today, type Company, type DocumentInput, type Party } from "./books.ts";

export interface QuotationInput extends Omit<DocumentInput, "kind" | "dueDate"> {
  validUntil: string;
  paymentDays?: number;
  taxMode: NonNullable<DocumentInput["taxMode"]>;
  terms: string;
}

export interface Quotation extends QuotationInput {
  id: string;
  number: string;
  company: Company;
  party: Party;
  subtotal: number;
  tax: number;
  total: number;
  status: "draft" | "sent" | "accepted" | "declined" | "converted";
  fulfillments?: import("./fulfillment.ts").Fulfillment[];
  salesOrder?: { number: string; date: string };
  invoiceId?: string;
}

export type QuotationCommand =
  | { type: "saveQuotation"; id?: string; quotation: QuotationInput }
  | { type: "setQuotationStatus"; id: string; status: "sent" | "accepted" | "declined" }
  | { type: "deleteQuotation"; id: string }
  | { type: "convertQuotation"; id: string };

export function quotationStatus(q: Quotation, asOf = today()) {
  if (!q.salesOrder && q.status !== "converted" && q.status !== "declined" && q.validUntil < asOf)
    return "expired";
  return q.status;
}

export function paymentDueDate(date: string, days: number) {
  const due = new Date(date);
  due.setUTCDate(due.getUTCDate() + days);
  if (!Number.isFinite(due.getTime()) || due.getUTCFullYear() > 9999) return "";
  return due.toISOString().slice(0, 10);
}
