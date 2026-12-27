import type { Command, Route } from "./books.ts";

export const roleLabels = {
  accountant: "Accountant",
  clerk: "Entry clerk",
  viewer: "Viewer",
} as const;
export type Member = {
  id: string;
  username: string;
  role: keyof typeof roleLabels;
  companyId: string;
};

// New commands stay owner-only until their effect on the books is reviewed.
const accounting = new Set<Command["type"]>([
  "saveInvoice",
  "setRecurring",
  "cancelRecurring",
  "generateRecurring",
  "deleteDraft",
  "voidInvoice",
  "saveParty",
  "importParties",
  "saveStockItem",
  "saveWarehouse",
  "transferStock",
  "startSalesOrder",
  "recordFulfillment",
  "billFulfillment",
  "saveOrder",
  "confirmOrder",
  "cancelOrder",
  "convertOrder",
  "saveQuotation",
  "deleteQuotation",
  "setQuotationStatus",
  "convertQuotation",
  "issueNote",
  "reverseNote",
  "recordPortal",
  "retirePortal",
  "reconcileBank",
  "unreconcileBank",
  "pay",
  "reversePayment",
  "allocatePayment",
  "recordAdvance",
  "refundAdvance",
  "applyAdvance",
  "reverseAdvance",
  "reverseVoucher",
]);

export function canSave(member: Member, command: Command) {
  if (member.role === "clerk") return command?.type === "saveInvoice" && command.issue === false;
  if (member.role !== "accountant") return false;
  if (command?.type === "postVoucher")
    return ["expense", "transfer", "capital", "journal"].includes(command.voucher?.kind);
  return accounting.has(command?.type);
}

export function canPost(member?: Member) {
  return !member || member.role === "accountant";
}

export function canOpen(member: Member, route: Route) {
  switch (route.page) {
    case "settings":
    case "openings":
    case "yearEnd":
    case "template":
      return false;
    case "capture":
    case "compose":
      return member.role !== "viewer";
    case "notes":
    case "advances":
      return canPost(member) || (!route.invoiceId && !route.create);
    case "allocate":
    case "import":
      return member.role === "accountant";
    default:
      return !("create" in route && route.create && member.role !== "accountant");
  }
}
