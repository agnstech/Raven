const groups = {
  "Company, contacts & stock": {
    createCompany: "Company created",
    updateCompany: "Company updated",
    saveTemplate: "Invoice design saved",
    saveParty: "Contact saved",
    importParties: "Contacts imported",
    saveStockItem: "Stock item saved",
    transferStock: "Stock transferred",
    saveWarehouse: "Warehouse saved",
    importMigration: "Opening items imported or settled",
  },
  "Invoices & returns": {
    setIssueApproval: "Approval policy changed",
    approveAndIssue: "Draft approved and issued",
    returnDraft: "Draft returned",
    issueNote: "Return recorded",
    reverseNote: "Return reversed",
    saveInvoice: "Document saved",
    setRecurring: "Monthly drafts scheduled",
    cancelRecurring: "Monthly drafts stopped",
    generateRecurring: "Monthly draft created",
    voidInvoice: "Document voided",
    deleteDraft: "Draft deleted",
    recordPortal: "Portal reference recorded",
    retirePortal: "Portal reference retired",
  },
  "Quotes & orders": {
    startSalesOrder: "Sales order started",
    voidFulfillment: "Delivery or receipt cancelled",
    recordFulfillment: "Delivery or receipt recorded",
    billFulfillment: "Delivery or receipt billed",
    saveQuotation: "Quotation saved",
    setQuotationStatus: "Quotation status updated",
    convertQuotation: "Quotation converted",
    deleteQuotation: "Quotation deleted",
    saveOrder: "Purchase order saved",
    confirmOrder: "Purchase order confirmed",
    cancelOrder: "Purchase order cancelled",
    convertOrder: "Purchase order converted",
  },
  "Payments & advances": {
    pay: "Payment recorded",
    allocatePayment: "Payment allocated",
    reversePayment: "Payment reversed",
    recordAdvance: "Advance recorded",
    applyAdvance: "Advance applied",
    refundAdvance: "Advance refunded",
    reverseAdvance: "Advance entry reversed",
  },
  "Accounts & banking": {
    postVoucher: "Voucher posted",
    createAccount: "Ledger created",
    setAccountArchived: "Ledger status changed",
    reverseVoucher: "Voucher reversed",
    reconcileBank: "Bank entry reconciled",
    unreconcileBank: "Bank reconciliation removed",
    importOpenings: "Opening balances imported",
  },
  "Locks & year-end": {
    closeMonth: "Month closed",
    closeYear: "Financial year closed",
    setPeriodLock: "Date lock changed",
  },
};

const actions = new Map(
  Object.entries(groups).flatMap(([category, entries]) =>
    Object.entries(entries).map(([key, label]) => [key, { category, label }] as const),
  ),
);

export function actionLabel(key: string) {
  return actions.get(key)?.label ?? key;
}
export function actionCategory(key: string) {
  return actions.get(key)?.category ?? "Other";
}

export function auditOptions(events: readonly { action: string }[], category: string) {
  const names = [...new Set(events.map((event) => event.action))];
  return {
    categories: [...new Set(names.map(actionCategory))].sort(),
    options: category
      ? names
          .filter((name) => actionCategory(name) === category)
          .sort((a, b) => actionLabel(a).localeCompare(actionLabel(b)))
      : [],
  };
}

export function matchesAction(name: string, category: string, action: string) {
  return (!category || actionCategory(name) === category) && (!action || name === action);
}
