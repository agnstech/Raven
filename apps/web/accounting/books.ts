import type { MigrationCommand } from "./migration.ts";
import type { PortalCommand, PortalRecord } from "./portal.ts";
import type { Advance, AdvanceCommand } from "./advances.ts";
import type {
  Voucher,
  VoucherAccount,
  VoucherCommand,
  AccountGroup,
  CustomAccount,
} from "./vouchers.ts";
import type { StockItem, InventoryCommand } from "./inventory.ts";
import type { Reconciliation, ReconciliationCommand } from "./reconciliation.ts";
import type { Quotation, QuotationCommand } from "./quotations.ts";
import type { Note, NoteCommand } from "./notes.ts";
import type { PurchaseOrder, PurchaseOrderCommand } from "./purchaseOrders.ts";

// Browser and local server wire contract. All amounts are integer paise (INR).
export interface Template {
  font?: "serif" | "sans" | "mono";
  spacing?: "compact" | "normal" | "roomy";
  heading?: "left" | "right";
  rules?: "lines" | "grid" | "plain";
  logo?: string; // PNG/JPEG data URI for edits, or a logo key in stored invoices
  upiId?: string;
  bankDetails?: string;
  extra?: string;
  layout: "modern" | "classic" | "minimal";
  accent: string; // #rrggbb
  title: string;
  footer: string;
  terms: string;
  showTax: boolean; // hide column only for zero tax
}
export interface Details {
  name: string;
  email: string;
  phone: string;
  address: string;
  taxId: string;
}
export interface Company extends Details {
  requireIssueApproval?: boolean;
  id: string;
  prefix: string;
  salesPaymentDays?: number;
  resetNumbersByFY?: boolean;
  lockedThrough?: string;
  template: Template;
}
export interface Party extends Details {
  salesTerms?: {
    creditLimit?: number; // paise, including a zero limit
    discountBps?: number;
    prices: { itemId: string; unit: string; rate: number }[];
  };
  id: string;
  role: "customer" | "supplier" | "both";
}
export interface Item {
  itemId?: string;
  hsn?: string;
  unit?: string;
  description: string;
  quantity: number; // positive integer units
  rate: number; // paise, nonnegative
  taxBps: number; // 1800 = 18%
}
export interface DocumentInput {
  taxMode?: "local" | "interstate" | "none";
  placeOfSupply?: string;
  shipTo?: string;
  kind: "sale" | "purchase";
  partyId: string;
  date: string; // YYYY-MM-DD
  dueDate: string;
  reference: string; // optional vendor number or PO
  notes: string;
  items: Item[];
}
export interface Invoice extends DocumentInput {
  approval?: { revision: number; submittedBy: string; returned?: string };
  fiscalStart?: number;
  fiscalSequence?: number;
  issueSequence?: number;
  recurring?: { anchorDate: string; nextDate: string };
  lastRecurringDate?: string; // Retained across cancellation and draft deletion.
  recurringSourceId?: string;
  fulfillment?: { orderId: string; movementId: string; quantities: number[] };
  purchaseOrderId?: string;
  quotationId?: string;
  quotationTerms?: string;
  id: string;
  number: string;
  status: "draft" | "issued" | "void";
  subtotal: number;
  tax: number;
  total: number;
  paid: number;
  credited?: number; // Active credit/debit notes, including tax.
  company: Company; // frozen when issued
  party: Party;
}
export type PaymentSuggestion = Pick<Payment, "amount" | "method" | "date"> & { revision: number };
export interface Payment {
  batchId?: string;
  reversed?: boolean;
  id: string;
  invoiceId: string;
  partyId: string;
  date: string;
  amount: number;
  method: "bank" | "cash";
  reference: string;
}
export interface Posting {
  advanceId?: string;
  advanceEventId?: string;
  reversesAdvanceId?: string; // Original posting group offset by this correction.
  id: string; // unique line
  groupId: string;
  reversesPaymentId?: string; // A correction and its source cancel without a bank transfer.
  voucherId?: string; // journal event
  invoiceId: string;
  partyId: string;
  date: string;
  memo: string;
  account: VoucherAccount;
  accountGroup?: AccountGroup;
  debit: number;
  credit: number;
}
export interface AuditEvent {
  revision: number;
  created: string;
  action: string;
  target: string;
  detail: string;
}
export interface Books {
  portalRecords?: PortalRecord[];
  advances?: Advance[];
  audit: AuditEvent[];
  stockItems: StockItem[];
  warehouses?: import("./inventory.ts").Warehouse[];
  customAccounts?: CustomAccount[];
  vouchers: Voucher[];
  reconciliations: Reconciliation[];
  // Frozen logos are indexed once per company, even across many invoices.
  logos?: Record<string, string>;
  companies: { id: string; name: string }[];
  company: Company | null;
  revision: number; // per company, 0 on creation request
  parties: Party[];
  quotations: Quotation[];
  orders: PurchaseOrder[];
  invoices: Invoice[];
  notes: Note[];
  payments: Payment[];
  postings: Posting[]; // oldest insertion first
}
export type Command =
  | { type: "setIssueApproval"; enabled: boolean }
  | { type: "approveAndIssue"; id: string; draftRevision: number }
  | { type: "returnDraft"; id: string; draftRevision: number; reason: string }
  | MigrationCommand
  | PortalCommand
  | AdvanceCommand
  | import("./fulfillment.ts").FulfillmentCommand
  | PurchaseOrderCommand
  | {
      type: "allocatePayment";
      partyId: string;
      kind: "sale" | "purchase";
      date: string;
      method: "cash" | "bank";
      reference: string;
      amount: number;
      allocations: { invoiceId: string; amount: number }[];
    }
  | NoteCommand
  | QuotationCommand
  | VoucherCommand
  | { type: "createAccount"; name: string; group: AccountGroup }
  | { type: "setAccountArchived"; id: string; archived: boolean }
  | InventoryCommand
  | import("./inventory.ts").WarehouseCommand
  | ReconciliationCommand
  | {
      type: "importOpenings";
      date: string;
      rows: { account: string; debit: number; credit: number }[];
    }
  | { type: "closeYear"; through: string; reason: string }
  | { type: "closeMonth"; through: string; reason: string; reviewed: true }
  | { type: "setPeriodLock"; through: string; reason: string }
  | { type: "importParties"; parties: Omit<Party, "id">[] }
  | { type: "createCompany"; details: Details; prefix: string }
  | {
      type: "updateCompany";
      details: Details;
      prefix: string;
      salesPaymentDays?: number;
      resetNumbersByFY?: boolean;
    }
  | { type: "saveTemplate"; template: Template }
  | { type: "saveParty"; id?: string; party: Omit<Party, "id"> }
  | { type: "saveInvoice"; id?: string; invoice: DocumentInput; issue: boolean }
  | { type: "setRecurring"; id: string; firstDate: string }
  | { type: "cancelRecurring"; id: string; nextDate: string }
  | { type: "generateRecurring"; id: string; nextDate: string }
  | { type: "voidInvoice"; id: string }
  | { type: "deleteDraft"; id: string }
  | { type: "reversePayment"; id: string }
  | { type: "pay"; payment: Omit<Payment, "id" | "partyId" | "reversed" | "batchId"> };

export const defaultTemplate: Template = {
  layout: "modern",
  accent: "#5046d6",
  title: "Invoice",
  footer: "Thank you for your business.",
  terms: "",
  showTax: true,
};
export const emptyDetails: Details = { name: "", phone: "", email: "", address: "", taxId: "" };
export function gstComponents(mode: Invoice["taxMode"], tax: bigint, localShare?: bigint) {
  // Match Raven's printed document, including the spare paise on local tax.
  const cgst = mode === "local" ? (localShare ?? tax / 2n) : 0n;
  const sgst = mode === "local" ? tax - cgst : 0n;
  const igst = mode === "interstate" ? tax : 0n;
  return { cgst, sgst, igst, unallocated: tax - cgst - sgst - igst };
}

// Half-up tax per line, fail closed on unsafe intermediate or aggregate values.
export function totals(items: Item[]) {
  let subtotal = 0,
    tax = 0;
  for (const item of items) {
    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0 ||
      !Number.isSafeInteger(item.rate) ||
      item.rate < 0 ||
      !Number.isSafeInteger(item.taxBps) ||
      item.taxBps < 0 ||
      item.taxBps > 10000
    )
      throw new Error("Check the quantity, rate and tax on each line.");
    const value = item.rate * item.quantity;
    if (!Number.isSafeInteger(value)) throw new Error("Amount is too large.");
    subtotal += value;
    tax += Number((BigInt(value) * BigInt(item.taxBps) + 5000n) / 10000n);
    if (!Number.isSafeInteger(subtotal + tax)) throw new Error("Total is too large.");
  }
  return { subtotal, tax, total: subtotal + tax };
}
export function money(paise: number) {
  return (
    (paise < 0 ? "−" : "") +
    "₹" +
    (Math.abs(paise) / 100).toLocaleString("en-IN", {
      minimumFractionDigits: paise % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}
export function today() {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function displayDate(value: string) {
  return new Date(value + "T00:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
export type Route =
  | {
      page: "portal";
      invoiceId?: string;
      generateFrom?: "invoice" | "register" | "list";
      month?: string;
    }
  | {
      page: "advances";
      id?: string;
      partyId?: string;
      kind?: "sale" | "purchase";
      create?: boolean;
      invoiceId?: string;
    }
  | { page: "capture" | "daybook" }
  | { page: "gstrmatch" | "gst" | "control"; month?: string }
  | { page: "allocate"; partyId?: string; kind?: "sale" | "purchase" }
  | { page: "orders"; id?: string; create?: boolean }
  | { page: "notes"; id?: string; invoiceId?: string; create?: boolean }
  | {
      page: "settings";
      section?:
        | "general"
        | "invoices"
        | "import"
        | "shortcuts"
        | "company"
        | "protection"
        | "providers"
        | "gstProvider"
        | "connections";
    }
  | {
      page: "quotations";
      id?: string;
      create?: boolean;
      copy?: boolean;
      suggestion?: { customer: string; item: Item };
      partyId?: string;
    }
  | { page: "banking"; postingId?: string }
  | { page: "ageing" | "audit" | "yearEnd" | "openings" | "import" }
  | {
      page: "vouchers";
      id?: string;
      create?: boolean;
      expense?: { cash: "Cash" | "Bank"; memo: string; date: string; amount: string };
    }
  | { page: "inventory"; id?: string; create?: boolean }
  | { page: "ledger"; account?: string; chart?: boolean }
  | {
      page: "home" | "contacts" | "reports" | "template";
    }
  | { page: "sales" | "purchases"; filter?: "Open" | "Overdue" }
  | { page: "payments"; month?: string }
  | { page: "party"; id: string }
  | { page: "invoice"; id: string; payment?: PaymentSuggestion }
  | {
      page: "compose";
      kind: "sale" | "purchase";
      id?: string;
      partyId?: string;
      suggestion?: { item: Item; customer: string };
    };
export type Section = Exclude<Route["page"], "party" | "invoice" | "compose" | "allocate">;
export function sectionRoute(page: Section): Route {
  if (page === "control" || page === "gst" || page === "gstrmatch") return { page };
  return { page };
}
export interface ScreenProps {
  member?: import("./members.ts").Member;
  books: Books & { company: Company };
  route: Route;
  go: (route: Route) => void;
  save: (command: Command) => Promise<Books>; // updates parent, throws Error on failure, new records appended
  busy: boolean;
  editParty: (party?: Party, onSaved?: (party: Party) => void, role?: Party["role"]) => void;
  pay: (invoice: Invoice, suggestion?: PaymentSuggestion) => void;
}
