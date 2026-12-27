import { destinations, readProposal, type Proposal, type Destination } from "./agent";
import { displayDate, money, totals, type Books, type Command, type Route } from "./books";
import { paymentDueDate, quotationStatus } from "./quotations";
import type { Reply } from "./answers";
import { parseInvoice } from "./draft";
import { formatPaise, outstanding } from "./financialStatements";
import { cashData } from "./cashMovement";
import { ageingReport, reminder } from "./ageing";
import { stockBalances } from "./inventory";
import { ravenGuide } from "./ravenGuide";
import { localReport } from "./localReports";
import { dailyBrief } from "./dailyBrief";
import { gstChatAnswer } from "./gstChat";

export const permissions = [
  { id: "supervised", label: "Supervised", detail: "Review every change before saving." },
  {
    id: "edits",
    label: "Auto-accept edits",
    detail: "Save complete one-line sales and quotation drafts.",
  },
  {
    id: "auto",
    label: "Auto",
    detail: "Convert eligible orders and quotes. Save checked bill spreadsheets as drafts.",
  },
  {
    id: "full",
    label: "Full access",
    detail: "Also update quotes and confirm orders. Posting and sharing still need review.",
  },
] as const;
export type Permission = (typeof permissions)[number]["id"];

// Only directly typed, deterministic actions can run without a review.
type ChatCommand =
  | Extract<
      Command,
      {
        type:
          | "saveParty"
          | "saveOrder"
          | "createAccount"
          | "saveStockItem"
          | "convertQuotation"
          | "convertOrder"
          | "confirmOrder"
          | "saveQuotation"
          | "setQuotationStatus";
      }
    >
  | (Extract<Command, { type: "saveInvoice" }> & { issue: false });
type Action = {
  command: ChatCommand;
  title: string;
  detail: string;
  button: string;
  level: Exclude<Permission, "supervised">;
  review?: boolean;
};
export type ChatAction = Action & { company: string; revision: number; day: string };
export function mayRun(action: ChatAction, permission: Permission) {
  if (action.review) return false;
  if (permission === "full") return true;
  if (permission === "auto") return action.level !== "full";
  return permission === "edits" && action.level === "edits";
}
export function canApply(action: ChatAction, books: Books, day: string) {
  return (
    action.company === books.company?.id && action.revision === books.revision && day === action.day
  );
}

type Result = { reply: Reply } | { action: Action };

function view(text: string, label: string, route: Route): Result {
  return { reply: viewReply(text, label, route) };
}
function conversion(
  books: Books,
  day: string,
  target: string,
  buy: boolean,
  byContact: boolean,
): Result {
  const kind = buy ? "purchase order" : "quotation";
  const page = buy ? "orders" : "quotations";
  const byNumber = !byContact && /^(?:QT|PO)-\d+$/i.test(target);
  const source = buy ? books.orders : books.quotations;
  const matches = source.filter((row) =>
    byNumber
      ? row.number === target.toUpperCase()
      : row.party.name.trim().toLowerCase() === target.toLowerCase(),
  );
  if (!matches.length)
    return view(
      "I couldn’t find a matching " + kind + ". Use its exact number or contact name.",
      "View " + kind + "s",
      { page },
    );
  const eligible = matches.filter(
    (row) =>
      !row.invoiceId &&
      !row.fulfillments?.length &&
      !("salesOrder" in row && row.salesOrder) &&
      row.date <= day &&
      (row.status === "confirmed" ||
        (row.status === "accepted" && "validUntil" in row && row.validUntil >= day)),
  );
  if (matches.length > 1 && (byNumber || eligible.length !== 1)) {
    const choices = eligible.length && !byNumber ? eligible : matches;
    return {
      reply: {
        text: eligible.length
          ? byNumber
            ? "Several documents have this number. Review the register."
            : "Several documents match. Enter the number you want to convert."
          : "No current " + kind + " can be converted for this contact.",
        links: choices.slice(-5).map((row) => ({
          label: row.number + " · " + money(row.total),
          route: { page, id: row.id },
        })),
      },
    };
  }
  const row = eligible[0] ?? matches[0]!;
  if (row.invoiceId) {
    const linked = books.invoices.find(
      (doc) =>
        doc.id === row.invoiceId &&
        (buy ? doc.purchaseOrderId === row.id : doc.quotationId === row.id),
    );
    if (!linked)
      return view("The linked document is unavailable. Check " + row.number + ".", "View " + kind, {
        page,
        id: row.id,
      });
    return view(row.number + " was already converted.", "Open linked document", {
      page: "invoice",
      id: row.invoiceId,
    });
  }
  if (row.fulfillments?.length || ("salesOrder" in row && row.salesOrder))
    return view("Open the order to bill delivered or received quantities.", "Open order", {
      page,
      id: row.id,
    });
  if (!eligible.length) {
    const status = "validUntil" in row ? quotationStatus(row, day) : row.status;
    return view(
      row.number +
        (row.date > day ? " has a future date." : " is " + status + ".") +
        (buy
          ? " Convert a confirmed purchase order."
          : " Convert an accepted quotation within its validity period."),
      "View " + kind,
      { page, id: row.id },
    );
  }
  const party = books.parties.find((party) => party.id === row.partyId);
  if (!party || (party.role !== "both" && party.role !== (buy ? "supplier" : "customer")))
    return view("Check the current contact role for " + row.number + ".", "View " + kind, {
      page,
      id: row.id,
    });
  const due = paymentDueDate(day, "validUntil" in row ? (row.paymentDays ?? 0) : 0);
  return {
    action: {
      command: buy
        ? { type: "convertOrder", id: row.id }
        : { type: "convertQuotation", id: row.id },
      title: buy ? "Create purchase bill draft?" : "Create sales invoice draft?",
      detail: [
        row.number + " · " + party.name,
        money(row.total) + " · Due " + displayDate(due),
        "The original will be marked converted. No ledger or stock changes.",
      ].join("\n"),
      button: "Create draft",
      level: "auto",
      review: !byNumber || party.name !== row.party.name,
    },
  };
}

function lifecycle(books: Books, day: string, q: string): Result | undefined {
  const status =
    /^mark\s+(?:quotation\s+|quote\s+)?(QT-\d+)\s+(?:as\s+)?(sent|accepted|declined)$/i.exec(q);
  const order = /^confirm\s+(?:purchase order\s+|order\s+)?(PO-\d+)$/i.exec(q);
  if (!status && !order) return;
  const number = (status ?? order)![1]!.toUpperCase();
  const matches = (status ? books.quotations : books.orders).filter((r) => r.number === number);
  const row = matches[0];
  const page = status ? "quotations" : "orders";
  if (!row) return view("I couldn’t find " + number + ".", "Open register", { page });
  if (matches.length > 1)
    return view("Multiple documents match " + number + ".", "Open register", { page });
  const party = books.parties.find((party) => party.id === row.partyId);
  const next = status?.[2]?.toLowerCase();
  if (
    row.invoiceId ||
    !party ||
    (party.role !== "both" && party.role !== (status ? "customer" : "supplier")) ||
    row.date > day ||
    ("validUntil" in row && row.validUntil < day) ||
    row.status !== (next === "accepted" || next === "declined" ? "sent" : "draft")
  )
    return view(
      "Check the contact, date and current status of " + number + " before changing it.",
      "Review " + number,
      { page, id: row.id },
    );
  const command: ChatCommand =
    next === "accepted" || next === "declined" || next === "sent"
      ? { type: "setQuotationStatus", id: row.id, status: next }
      : { type: "confirmOrder", id: row.id };
  return {
    action: {
      command,
      level: "full",
      review: next === "declined" || party.name !== row.party.name,
      title: "Mark " + number + " " + (next ?? "confirmed") + "?",
      detail:
        party.name +
        " · " +
        money(row.total) +
        "\nOnly the status in Raven changes. No message will be sent.",
      button: "Update status",
    },
  };
}

export function paymentCommand(text: string) {
  const q = text.trim();
  return q
    .replace(
      /^(?:record\s+(?:a\s+)?|draft\s+(?:a\s+)?)?(?:receipt|(?:i\s+)?received)(?:\s+of)?\s+(?=[₹\d]|inr|rs\.)/i,
      "/receipt ",
    )
    .replace(
      /^(?:record\s+(?:a\s+)?|draft\s+(?:a\s+)?)?(?:supplier\s+)?payment(?:\s+of)?\s+(?=[₹\d]|inr|rs\.)/i,
      "/payment ",
    );
}

export function multipleLines(text: string) {
  return /[\r\n]|\b(?:and|plus|also)\s+(?:\d+|another|one|two|three)\b|\b(?:multiple|several|multi[- ]?line)\b|\d+\s*[x×]\s+.*\d+\s*[x×]\s+|(?:\bat\s+|₹)\d.*(?:\bat\s+|₹)\d/i.test(
    text,
  );
}

export function invoiceIntent(text: string) {
  return /^(?:(?:please\s+)?(?:draft|create|prepare|make)\s+(?:me\s+)?(?:an?\s+)?(?:sales?\s+)?invoice\b|\/invoice\b|invoice\s+.+\s+for\s+)/i.test(
    text.trim(),
  );
}

export function lineRequest(text: string) {
  if (/[\r\n]/.test(text.trim())) return;
  const clean = text
    .trim()
    .replace(
      /^(?:please\s+)?(?:(?:draft|create|prepare|make)\s+(?:an?\s+)?)?(?:sales?\s+)?(quote|quotation|invoice|\/invoice)\s+/i,
      "Invoice ",
    );
  const mode = /\s+(local|intra-state|interstate|inter-state|no GST)$/i.exec(clean);
  const draft = parseInvoice(mode ? clean.slice(0, mode.index) : clean);
  if (!draft) return;
  const quote =
    /^(?:please\s+)?(?:(?:draft|create|prepare|make)\s+(?:an?\s+)?)?(?:sales?\s+)?(?:quote|quotation)\s+/i.test(
      text.trim(),
    );
  const tag = mode?.[1]?.toLowerCase();
  const taxMode =
    tag === "local" || tag === "intra-state"
      ? "local"
      : tag === "interstate" || tag === "inter-state"
        ? "interstate"
        : tag === "no gst"
          ? "none"
          : undefined;
  return { draft, quote, taxMode } as const;
}

export function newDraft(
  books: Books,
  day: string,
  parsed: NonNullable<ReturnType<typeof lineRequest>>,
): Action | undefined {
  const {
    draft: { customer, item, total },
    quote,
    taxMode,
  } = parsed;
  const contacts = books.parties.filter(
    (p) => p.role !== "supplier" && p.name.toLowerCase() === customer.toLowerCase(),
  );
  if (contacts.length !== 1 || !taxMode) return;
  if (taxMode === "none" && item.taxBps) throw new Error("Check the GST rate and tax treatment.");
  const partyId = contacts[0]!.id;
  const common = { partyId, items: [item], reference: "", notes: "", date: day, taxMode };
  const terms = books.company?.salesPaymentDays;
  const until = paymentDueDate(day, quote ? 30 : (terms ?? 0));
  if (
    /[\r\n]|\d+\s*[x×]\s+|\bat\s+[₹\d]|\b(?:and|also|then)\s+(?:issue|send|post)\b/i.test(
      item.description,
    )
  )
    return;
  const duplicate = (quote ? books.quotations : books.invoices).some(
    (row) =>
      row.status === "draft" && row.partyId === partyId && row.date === day && row.total === total,
  );
  return {
    command: quote
      ? {
          type: "saveQuotation",
          quotation: {
            ...common,
            terms: "",
            validUntil: until,
            ...(terms !== undefined && { paymentDays: terms }),
          },
        }
      : { type: "saveInvoice", issue: false, invoice: { ...common, kind: "sale", dueDate: until } },
    title: quote ? "Save quotation draft?" : "Save sales invoice draft?",
    detail: [
      customer + " · " + money(total),
      item.quantity +
        " × " +
        item.description +
        " at " +
        money(item.rate) +
        " · " +
        item.taxBps / 100 +
        "% GST · " +
        taxMode,
      (quote ? "Valid until " : "Due ") +
        displayDate(until) +
        (quote && terms !== undefined ? " · Payment in " + terms + " days" : ""),
      duplicate
        ? "A draft for this contact and total already exists today. Check for a duplicate."
        : "No ledger or stock changes.",
    ].join("\n"),
    button: "Save draft",
    level: "edits",
    review: duplicate,
  };
}

export function localDocumentAction(text: string, books: Books, day: string): Result | undefined {
  const q = text
    .trim()
    .replace(/^please\s+/i, "")
    .replace(/\.$/, "");
  const eway =
    /^(?:(?:create|generate|prepare|make|review|show|open|cancel)\s+)?(?:an?\s+)?e[ -]?way\s*bill(?:\s+(?:for\s+)?(?:invoice\s+)?#?([\w/-]+))?$/i.exec(
      q,
    );
  if (eway) {
    const cancelling = /^cancel\s/i.test(q);
    const requested = eway[1]?.toUpperCase();
    const reference = books.portalRecords?.find(
      (r) => r.kind === "eway" && !r.inactive && r.number === requested,
    );
    const number = reference
      ? books.invoices.find((i) => i.id === reference.invoiceId)?.number.toUpperCase()
      : requested;
    const invoice = books.invoices.find(
      (i) => i.kind === "sale" && i.status === "issued" && i.number.toUpperCase() === number,
    );
    if (!invoice)
      return view(
        number
          ? "I couldn’t match that number to an issued sale. Choose the invoice in the register."
          : "Choose an issued sale to review its invoice reference number (IRN) and transport details.",
        "Open register",
        { page: "portal" },
      );
    const active = (books.portalRecords ?? []).filter(
      (r) => !r.inactive && r.invoiceId === invoice.id,
    );
    const bill = active.find((r) => r.kind === "eway");
    const detail = cancelling
      ? bill
        ? "Review e-way bill " +
          (reference ?? bill).number +
          " in the register. Only its generator can cancel it within 24 hours, before transit verification. No request has been sent."
        : "No active bill is recorded. Check the official portal before making changes."
      : bill
        ? "An active e-way bill is already recorded. Check " +
          bill.number +
          " before creating another."
        : active.some((r) => r.kind === "irn")
          ? "I found the IRN. Review the shipment details on the e-way bill page. Only an owner can approve generation there. Keep API credentials out of Chat."
          : "Add the registered invoice’s IRN first, or record an existing e-way bill.";
    return view(
      invoice.number + " · " + invoice.party.name + " · " + money(invoice.total) + "\n" + detail,
      "Review invoice",
      {
        page: "portal",
        invoiceId: invoice.id,
        ...(!cancelling &&
          !bill &&
          active.some((r) => r.kind === "irn") && { generateFrom: "register" as const }),
      },
    );
  }
  const direct = /^(?:add|create) (?:a |an )?(customer|supplier) (?:named )?(.+)$/i.exec(q);
  if (direct && !/[,;:@\d]|\b(?:and|with|phone|gstin|email|then|also)\b/i.test(direct[2]!)) {
    const proposal = readProposal({
      tool: "contact",
      role: direct[1]!.toLowerCase(),
      name: direct[2],
    });
    return resolveProposal(proposal, books, day);
  }
  const nav = /^(?:open|go to|take me to) (.+)$/i.exec(q);
  if (nav) {
    const page = (Object.keys(destinations) as Destination[]).find(
      (k) => k.toLowerCase() === nav[1]!.toLowerCase(),
    );
    if (page) return resolveProposal({ tool: "open", page }, books, day);
  }
  const status = lifecycle(books, day, q);
  if (status) return status;
  const invoice =
    /^(?:(?:create|make|prepare|draft|generate)\s+(?:an?\s+)?)?(?:sales?\s+)?invoice\s+(?:from|using|for)\s+(?:(?:the\s+)?(?:accepted\s+)?(?:sales?\s+)?(?:quote|quotation)\s+(?:for\s+)?|(?=QT-\d+))#?(.+)$/i.exec(
      q,
    ) ??
    /^(?:convert|turn)\s+(?:(?:the\s+)?(?:accepted\s+)?(?:sales?\s+)?(?:quote|quotation)\s+(?:for\s+)?|(?=QT-\d+))#?(.+?)\s+(?:to|into)\s+(?:an?\s+)?(?:sales?\s+)?invoice(?:\s+draft)?$/i.exec(
      q,
    ) ??
    /^(?:(?:create|make|prepare|draft|generate)\s+(?:an?\s+)?)?(?:sales?\s+)?invoice\s+(?:from|using)\s+(.+?)(?:['’]s)?\s+(?:quote|quotation)$/i.exec(
      q,
    ) ??
    /^\/convert\s+(QT-\d+)$/i.exec(q);
  if (invoice)
    return conversion(
      books,
      day,
      invoice[1]!.trim(),
      false,
      /\b(?:quote|quotation)\s+for\s+|\s(?:quote|quotation)$/i.test(q),
    );
  const purchase =
    /^(?:(?:create|make|prepare|draft)\s+(?:a\s+)?)?(?:purchase\s+)?bill\s+(?:from|using)\s+(?:(?:purchase\s+)?order\s+(?:for\s+)?|(?=PO-\d+))#?(.+)$/i.exec(
      q,
    ) ??
    /^convert\s+(?:(?:purchase\s+)?order\s+(?:for\s+)?|(?=PO-\d+))#?(.+?)\s+(?:to|into)\s+(?:a\s+)?(?:purchase\s+)?bill(?:\s+draft)?$/i.exec(
      q,
    ) ??
    /^\/convert\s+(PO-\d+)$/i.exec(q);
  if (purchase)
    return conversion(books, day, purchase[1]!.trim(), true, /\border\s+for\s+/i.test(q));
  if (
    /^\/convert\b|^(?:convert|turn|confirm|mark)\s+(?:(?:the|sales?|purchase|accepted)\s+)*(?:quote|quotation|order|QT-|PO-)|\binvoice\s+from\s+(?:an?\s+)?(?:sales?\s+)?(?:quote|quotation)\b|\bbill\s+from\s+(?:an?\s+)?(?:purchase\s+)?order\b/i.test(
      q,
    )
  ) {
    const buy = /\b(?:order|PO-|bill)\b/i.test(q);
    return view(
      "Use the full number, such as “Invoice from QT-00001” or “Bill from PO-00001”.",
      buy ? "Open purchase orders" : "Open quotations",
      { page: buy ? "orders" : "quotations" },
    );
  }
}

export function resolveProposal(proposal: Proposal, books: Books, day: string): Result {
  function review(command: ChatCommand, title: string, detail: string, button: string): Result {
    return { action: { command, title, detail, button, level: "full", review: true } };
  }
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  switch (proposal.tool) {
    case "open":
      return view("Open this page in Raven.", proposal.page, destinations[proposal.page]);
    case "lookup": {
      const { target } = proposal;
      const matches: Reply["links"] = [];
      for (const p of books.parties)
        if (same(p.name, target))
          matches.push({ label: p.name + " · " + p.role, route: { page: "party", id: p.id } });
      for (const d of books.invoices)
        if (d.number && same(d.number, target))
          matches.push({
            label: d.number + " · " + d.party.name + " · " + money(d.total),
            route: { page: "invoice", id: d.id },
          });
      for (const page of ["quotations", "orders"] as const)
        for (const d of books[page])
          if (same(d.number, target))
            matches.push({
              label: d.number + " · " + d.party.name + " · " + money(d.total),
              route: { page, id: d.id },
            });
      return {
        reply: {
          text:
            matches.length === 1
              ? "Found in this company."
              : matches.length
                ? "Several matches. Check the register."
                : "No exact match. Check the contact name or document number.",
          links: matches.slice(0, 5),
        },
      };
    }
    case "convert": {
      const result = conversion(books, day, proposal.number, /^PO-/i.test(proposal.number), false);
      if ("action" in result) result.action.review = true;
      return result;
    }
    case "contact": {
      const { party } = proposal;
      if (
        books.parties.some(
          (p) => same(p.name, party.name) || (party.taxId && same(p.taxId, party.taxId)),
        )
      )
        return view("A contact with that name or GSTIN already exists.", "View contacts", {
          page: "contacts",
        });
      return review(
        { type: "saveParty", party },
        "Add contact?",
        [
          party.name + " · " + party.role,
          party.phone && "Phone · " + party.phone,
          party.email && "Email · " + party.email,
          party.address && "Address · " + party.address,
          party.taxId && "GSTIN · " + party.taxId,
        ]
          .filter(Boolean)
          .join("\n"),
        "Add contact",
      );
    }
    case "account":
      return review(
        { type: "createAccount", group: proposal.group, name: proposal.name },
        "Create account?",
        proposal.name + " · " + proposal.group,
        "Create account",
      );
    case "stock": {
      const { sku, name, unit, rate, taxBps } = proposal;
      return review(
        {
          type: "saveStockItem",
          item: { sku, name, unit, rate, taxBps, openingQty: 0, reorderLevel: 0 },
        },
        "Add stock item?",
        [
          sku + " · " + name,
          money(rate) + " per " + unit + " · " + taxBps / 100 + "% GST",
          "Opening quantity and reorder level are zero.",
        ].join("\n"),
        "Add item",
      );
    }
    case "document": {
      const { contact, kind, taxMode, days, items } = proposal;
      const buy = kind === "purchase" || kind === "order";
      const parties = books.parties.filter(
        (p) => same(p.name, contact) && p.role !== (buy ? "customer" : "supplier"),
      );
      if (parties.length !== 1)
        return view(
          "Use one exact " + (buy ? "supplier" : "customer") + " name from this company.",
          "View contacts",
          { page: "contacts" },
        );
      const party = parties[0]!;
      const until = paymentDueDate(day, days);
      const common = { partyId: party.id, taxMode, date: day, items, notes: "", reference: "" };
      const command: ChatCommand =
        kind === "quotation"
          ? { type: "saveQuotation", quotation: { ...common, validUntil: until, terms: "" } }
          : kind === "order"
            ? { type: "saveOrder", order: { ...common, expectedDate: until, terms: "" } }
            : { type: "saveInvoice", issue: false, invoice: { ...common, kind, dueDate: until } };
      const names = {
        sale: "sales invoice",
        purchase: "purchase bill",
        order: "purchase order",
        quotation: "quotation",
      };
      const deadline =
        kind === "order" ? "Expected " : kind === "quotation" ? "Valid until " : "Due ";
      const { tax, total } = totals(items);
      return review(
        command,
        "Save " + names[kind] + " draft?",
        [
          party.name + " · " + displayDate(day),
          ...items.map(
            (i) =>
              i.quantity +
              " × " +
              i.description +
              " at " +
              money(i.rate) +
              " · " +
              i.taxBps / 100 +
              "% GST",
          ),
          "GST · " + taxMode + " · " + money(tax),
          "Total " + money(total) + " · " + deadline + displayDate(until),
          "No stock links or ledger postings. Check for duplicates before saving.",
        ].join("\n"),
        "Save draft",
      );
    }
  }
}

export function savedAction(action: ChatAction, next: Books): Reply {
  const command = action.command;
  switch (command.type) {
    case "saveParty":
      return viewReply("Added " + command.party.name + ".", "View contacts", { page: "contacts" });
    case "saveStockItem":
      return viewReply(
        "Added " + command.item.sku + " · " + command.item.name + ".",
        "View inventory",
        { page: "inventory" },
      );
    case "createAccount":
      return viewReply(
        "Created " + command.name + " under " + command.group + ".",
        "View accounts",
        { page: "ledger", chart: true },
      );
    case "saveOrder": {
      const row = next.orders.at(-1)!;
      return viewReply(
        "Saved " + row.number + " · " + row.party.name + " · " + money(row.total),
        "Review order",
        { page: "orders", id: row.id },
      );
    }
    case "saveQuotation": {
      const row = next.quotations.at(-1)!;
      return viewReply(
        "Saved " +
          row.number +
          " · " +
          row.party.name +
          " · " +
          money(row.total) +
          " · Valid until " +
          displayDate(row.validUntil),
        "View quotation",
        { page: "quotations", id: row.id },
      );
    }
    case "confirmOrder":
    case "setQuotationStatus": {
      const quote = command.type === "setQuotationStatus";
      const row = (quote ? next.quotations : next.orders).find((row) => row.id === command.id)!;
      return viewReply(
        row.number + " marked " + row.status + " in Raven. No message was sent.",
        "View " + row.number,
        { page: quote ? "quotations" : "orders", id: row.id },
      );
    }
    default: {
      const row =
        command.type === "saveInvoice"
          ? next.invoices.at(-1)
          : next.invoices.findLast((d) =>
              command.type === "convertQuotation"
                ? d.quotationId === command.id
                : d.purchaseOrderId === command.id,
            );
      if (!row) return { text: "Saved. Check the register for the new draft.", links: [] };
      const name = row.kind === "sale" ? "sales invoice" : "purchase bill";
      return viewReply(
        "Saved " +
          name +
          " draft · " +
          row.party.name +
          " · " +
          money(row.total) +
          " · Due " +
          displayDate(row.dueDate) +
          ". No ledger or stock changes.",
        "Review draft",
        { page: "invoice", id: row.id },
      );
    }
  }
}
function viewReply(text: string, label: string, route: Route): Reply {
  return { text, links: [{ label, route }] };
}

export function localAnswer(q: string, books: Books, day: string): Reply | undefined {
  const answer = readBooks(q, books, day);
  return answer && { ...answer, reportDate: day };
}

function readBooks(q: string, books: Books, day: string): Reply | undefined {
  const brief = dailyBrief(q, books, day);
  if (brief) return brief;
  const gst = gstChatAnswer(q, books, day);
  if (gst) return gst;
  const report = localReport(q, books, day);
  if (report) return report;
  q = q.trim().replace(/^please\s+/i, "");
  if (
    /^(?:(?:show|review) )?(?:cash (?:flow|movement)|how much cash (?:came in|went out))\??$/i.test(
      q,
    )
  ) {
    const { receipts, payments } = cashData(books);
    return viewReply(
      [
        "Cash and bank · All time",
        "Receipts " + formatPaise(receipts),
        "Payments " + formatPaise(payments),
        "Net movement " + formatPaise(receipts - payments),
      ].join("\n"),
      "View overview",
      { page: "home" },
    );
  }
  if (
    /^(?:(?:show|list) )?(?:low stock(?: items)?|what (?:do i need to|should i) reorder)\??$/i.test(
      q,
    )
  ) {
    const low = Array.from(stockBalances(books).values())
      .filter(({ item, onHand }) => onHand <= item.reorderLevel)
      .sort((a, b) =>
        a.onHand === b.onHand
          ? a.item.name.localeCompare(b.item.name)
          : a.onHand < b.onHand
            ? -1
            : 1,
      );
    return viewReply(
      [
        low.length
          ? low.length + " at or below reorder level"
          : "No items at or below reorder level.",
        ...low
          .slice(0, 5)
          .map(
            ({ item, onHand }) =>
              item.sku +
              " · " +
              item.name +
              " · " +
              onHand.toLocaleString("en-IN") +
              " " +
              item.unit +
              " left",
          ),
      ].join("\n"),
      "Review inventory",
      { page: "inventory" },
    );
  }
  const request = /^(?:draft|prepare|write) (?:a )?payment reminder(?: for (.+?))?\??$/i.exec(q);
  if (request) {
    const name = request[1]?.toLowerCase();
    const report = ageingReport(books, "sale", day);
    const groups = name
      ? report.rows.filter((row) => row.party.name.toLowerCase() === name)
      : report.rows;
    if (groups.length !== 1)
      return viewReply(
        !groups.length
          ? "No matching customer with an open invoice."
          : "Choose a customer in Outstanding balances or type “Draft a payment reminder for” and their exact name.",
        "View outstanding balances",
        { page: "ageing" },
      );
    const group = groups[0]!;
    if (group.lines.length > 30)
      return viewReply(
        "Review the full invoice list before preparing this reminder.",
        "View outstanding balances",
        { page: "ageing" },
      );
    return {
      ...viewReply("Reminder draft · Review before sharing. Nothing sent.", "Check customer", {
        page: "party",
        id: group.party.id,
      }),
      reminder: reminder(group, books.company!.name, day),
    };
  }
  if (
    /\b(?:bank statement|bank reconciliation|bank pdf)\b/i.test(q) &&
    /\b(?:how|upload|import|pdf|csv|open|load)\b/i.test(q)
  ) {
    return viewReply(
      "Open Bank reconciliation and choose Open. Use a text PDF with an aligned transaction table or a UTF-8 CSV. Review the date, amount and direction before confirming matches.",
      "Open bank reconciliation",
      { page: "banking" },
    );
  }
  if (
    /\b(?:tally(?:\s*prime)?|busy)\b/i.test(q) &&
    /\b(?:import(?:ing)?|export(?:ing)?|transfer|switch(?:ing)?|migrat(?:e|ion|ing)|mov(?:e|ing)|bring|data|books|from)\b/i.test(
      q,
    )
  ) {
    const help = ravenGuide.find((row) =>
      /\b(?:tally(?:prime)?|busy)\b/i.test(row.steps + " " + row.title),
    );
    if (help)
      return viewReply(help.steps, "Open import settings", { page: "settings", section: "import" });
  }
  const buy =
    /^(?:what do i need to pay|(?:show |list )?(?:open |unpaid )?(?:bills to pay|payables|overdue bills))\??$/i.test(
      q,
    );
  if (
    !buy &&
    !/^(?:who owes me money|(?:show |list )?(?:open |unpaid )?(?:money to collect|receivables|overdue invoices))\??$/i.test(
      q,
    )
  )
    return;
  const overdue = /overdue/i.test(q);
  const rows = books.invoices.filter(
    (doc) =>
      doc.kind === (buy ? "purchase" : "sale") &&
      doc.status === "issued" &&
      (!overdue || doc.dueDate < day) &&
      outstanding(doc) > 0,
  );
  const amount = rows.reduce((sum, doc) => sum + BigInt(outstanding(doc)), 0n);
  const names = new Map<string, { name: string; total: bigint }>();
  for (const doc of rows) {
    const key = doc.partyId;
    names.set(key, {
      name: doc.party.name,
      total: (names.get(key)?.total ?? 0n) + BigInt(outstanding(doc)),
    });
  }
  const largest = [...names.values()]
    .sort((a, b) => (a.total === b.total ? 0 : a.total > b.total ? -1 : 1))
    .slice(0, 5);
  const text = [
    formatPaise(amount) +
      (overdue ? " overdue" : "") +
      (buy ? " to pay" : " to collect") +
      " · " +
      rows.length +
      " open " +
      (buy ? "bills" : "invoices"),
    ...largest.map(({ name, total }) => name + " · " + formatPaise(total)),
  ].join("\n");
  return viewReply(text, overdue ? "View overdue" : "View open documents", {
    page: buy ? "purchases" : "sales",
    filter: overdue ? "Overdue" : "Open",
  });
}
