import type { Advance, AdvanceEvent } from "./advances.ts";
import { gstComponents, totals, type Books, type Invoice, type Party } from "./books.ts";
import { formatPaise } from "./financialStatements.ts";
import { gstStateCode, inspectGstin } from "./gstin.ts";
import { isHsnCode } from "./inventory.ts";
import type { Note } from "./notes.ts";

type Register = Pick<Books, "invoices" | "notes" | "postings" | "advances"> &
  Partial<Pick<Books, "parties">>;
export const checks = [
  "GSTIN",
  "HSN / SAC",
  "Place of supply",
  "Address",
  "Document",
  "Tax",
  "Posting",
] as const;
type Check = (typeof checks)[number];
type Flag = { check: Check; message: string };

export const gstTaxModes = { local: "Intra-state", interstate: "Inter-state", none: "No tax" };

export function gstinIssue(id: ReturnType<typeof inspectGstin>, role: string) {
  if (id.kind === "empty") return role + " GSTIN missing. Confirm registration status.";
  return id.kind === "standard" ? "" : role + " GSTIN · " + id.message;
}

export function placeOfSupplyIssue(
  place: string,
  supplierCode: string,
  taxMode: Invoice["taxMode"],
) {
  if (!place) return "Confirm the place of supply on the source document.";
  const code = gstStateCode(place);
  if (!code) return "Check the place of supply for an unknown or conflicting state name or code.";
  if (
    supplierCode &&
    (taxMode === "local" || taxMode === "interstate") &&
    (code === supplierCode) !== (taxMode === "local")
  )
    return `Check the ${gstTaxModes[taxMode].toLowerCase()} tax mode against supplier state ${supplierCode} and place of supply ${code}. Confirm any special treatment.`;
  return "";
}

function summary() {
  return {
    count: 0,
    notes: 0,
    subtotal: 0n,
    tax: 0n,
    ...gstComponents(undefined, 0n),
    ledgerBase: 0n,
    ledgerTax: 0n,
  };
}

type Journal = { group: string; date: string; base: bigint; tax: bigint; conflict: boolean };

function journal(books: Register, month: string) {
  const sale = summary();
  const purchase = summary();
  const entries = new Map<string, Journal>();
  const notes = new Set(books.notes.map((n) => n.id));
  const months = new Set<string>();
  for (const p of books.postings) {
    const outward = p.account === "Sales" || p.account === "Output tax";
    if (!outward && p.account !== "Purchases" && p.account !== "Input tax") continue;
    months.add(p.date.slice(0, 7));
    const amount = (BigInt(p.credit) - BigInt(p.debit)) * (outward ? 1n : -1n);
    const tax = p.account === "Input tax" || p.account === "Output tax";
    if (p.date.startsWith(month)) {
      const side = outward ? sale : purchase;
      if (tax) side.ledgerTax += amount;
      else side.ledgerBase += amount;
    }

    // The first revenue/cost group is the issue. Notes use their own IDs.
    // Later void/reversal groups still count in the independent ledger totals.
    const key = notes.has(p.groupId) ? p.groupId : p.invoiceId;
    const entry = entries.get(key) ?? {
      group: p.groupId,
      date: p.date,
      base: 0n,
      tax: 0n,
      conflict: false,
    };
    if (entry.group !== p.groupId) continue;
    if (entry.date !== p.date) entry.conflict = true;
    if (tax) {
      entry.tax += amount;
      entry.date = p.date;
    } else entry.base += amount;
    entries.set(key, entry);
  }
  return { sale, purchase, entries, months };
}

function invoiceLine(item: Invoice["items"][number], index: number) {
  const line = { item, quantity: item.quantity, index };
  try {
    return { ...line, ...totals([item]) };
  } catch {
    return { ...line, subtotal: null, tax: null };
  }
}

function review(invoice: Invoice, note: Note | undefined, entry: Journal | undefined) {
  const doc = note ?? invoice;
  const sign = note ? -1n : 1n;
  const subtotal = sign * BigInt(doc.subtotal);
  const tax = sign * BigInt(doc.tax);
  const flags: Flag[] = [];
  const flag = (check: Check, message: string) => flags.push({ check, message });
  const { company, party, taxMode, items } = invoice;
  const place = invoice.placeOfSupply?.trim() ?? "";
  const sale = invoice.kind === "sale";
  const companyId = inspectGstin(company.taxId);
  const partyId = inspectGstin(party.taxId);
  for (const [role, id] of [
    ["Company", companyId],
    [sale ? "Customer" : "Supplier", partyId],
  ] as const) {
    const issue = gstinIssue(id, role);
    if (issue) flag("GSTIN", issue);
  }
  const supplier = sale ? companyId : partyId;
  const placeIssue = placeOfSupplyIssue(
    place,
    supplier.kind === "standard" ? supplier.stateCode : "",
    taxMode,
  );
  if (placeIssue) flag("Place of supply", placeIssue);
  if (sale && (!company.address.trim() || !party.address.trim()))
    flag("Address", "Seller or buyer address missing. Confirm the address if e-invoicing applies.");
  if (!taxMode) flag("Tax", "Confirm the missing tax mode before allocating tax.");
  if (sale && !/^[a-z0-9/-]{1,16}$/i.test(doc.number))
    flag("Document", "Check the document number, length and characters.");
  if (!sale && !invoice.reference.trim())
    flag("Document", "Match the bill to the supplier’s invoice number.");
  if (note && (note.date < invoice.date || note.kind !== (sale ? "credit" : "debit")))
    flag("Document", "Check the note date and type against its original document.");

  // Returned quantities use frozen note amounts. Recomputing their tax would lose
  // differences carried from partial returns on the same line.
  const lines = note
    ? note.lines.map((line) => ({ ...line, item: items[line.index] }))
    : items.map(invoiceLine);
  if (lines.some((line) => !isHsnCode(line.item?.hsn?.trim() ?? "")))
    flag("HSN / SAC", "Check missing or unusual HSN / SAC codes on the lines below.");
  if (taxMode === "none" && (tax || lines.some((line) => line.item?.taxBps)))
    flag("Tax", "Tax or a rate is recorded on a no-tax document.");
  if (
    !lines.length ||
    lines.some((line) => !line.item || line.item.rate * line.quantity !== line.subtotal) ||
    lines.reduce((sum, line) => sum + BigInt(line.subtotal ?? 0), 0n) !== BigInt(doc.subtotal) ||
    lines.reduce((sum, line) => sum + BigInt(line.tax ?? 0), 0n) !== BigInt(doc.tax) ||
    doc.subtotal + doc.tax !== doc.total
  )
    flag("Tax", "Reconcile the saved lines, pre-tax amount, tax and total.");
  if (!entry) flag("Posting", "No posting found. The document date is used for review.");
  else {
    if (entry.date !== doc.date || entry.conflict)
      flag("Posting", "Compare the document date with the dates in the ledger.");
    if (entry.base !== subtotal || entry.tax !== tax)
      flag("Posting", "Check pre-tax and tax postings against the saved amounts.");
  }
  return {
    invoice,
    note,
    lines,
    flags,
    place,
    subtotal,
    tax,
    ...gstComponents(taxMode, tax, note?.cgst === undefined ? undefined : -BigInt(note.cgst)),
    total: sign * BigInt(doc.total),
    date: entry?.date ?? doc.date,
    posted: !!entry,
    mode: taxMode ? gstTaxModes[taxMode] : "Unspecified",
    type: note
      ? note.kind === "credit"
        ? "Credit note"
        : "Debit note"
      : sale
        ? "Invoice"
        : "Bill",
    doc,
  };
}

export type GstRow = ReturnType<typeof review>;

type AdvanceRow = {
  advance: Advance;
  movement: Advance | AdvanceEvent;
  party: Party | undefined;
  invoice: Invoice | undefined;
  label: string;
};

function advanceGroup(side: string, funding: string) {
  return { side, funding, rows: [] as AdvanceRow[], funded: 0n, applied: 0n, refunded: 0n };
}

function advanceMovements(
  books: Register,
  invoices: ReadonlyMap<string, Invoice>,
  month: string,
  months: Set<string>,
) {
  const customers = advanceGroup("Customer", "Received");
  const suppliers = advanceGroup("Supplier", "Paid");
  const groups = [customers, suppliers];
  if (!books.advances?.length) return groups;
  const parties = new Map(books.parties?.map((party) => [party.id, party]));
  for (const advance of books.advances) {
    if (advance.reversed) continue;
    const group = advance.kind === "sale" ? customers : suppliers;
    const party = parties.get(advance.partyId);
    // Corrections cancel the original movement. Later applications have their own period.
    for (const movement of [advance, ...advance.events]) {
      if (movement.reversed) continue;
      months.add(movement.date.slice(0, 7));
      if (!movement.date.startsWith(month)) continue;
      let label = group.funding;
      let invoice: Invoice | undefined;
      if (!("type" in movement)) group.funded += BigInt(movement.amount);
      else if (movement.type === "apply") {
        label = "Applied";
        invoice = invoices.get(movement.invoiceId);
        group.applied += BigInt(movement.amount);
      } else {
        label = "Refunded";
        group.refunded += BigInt(movement.amount);
      }
      group.rows.push({ advance, movement, party, invoice, label });
    }
  }
  for (const group of groups)
    group.rows.sort((a, b) => b.movement.date.localeCompare(a.movement.date));
  return groups;
}

export function gstReport(books: Register, month = "") {
  const { sale, purchase, entries, months } = journal(books, month);
  const invoices = new Map<string, Invoice>();
  const rows: GstRow[] = [];
  const first = new Map<string, Invoice | Note>();
  const conflicts = new Map<string, Invoice | Note>();
  function add(invoice: Invoice, note?: Note) {
    const doc = note ?? invoice;
    // Number uniqueness follows the issue year, even when reviewing one posting month.
    if (invoice.kind === "sale" && doc.number.trim()) {
      const year = Number(doc.date.slice(0, 4)) - (doc.date.slice(5, 7) < "04" ? 1 : 0);
      const key = [invoice.company.taxId.trim(), year, note ? "note" : "invoice", doc.number.trim()]
        .join("|")
        .toUpperCase();
      const previous = first.get(key);
      if (previous) {
        conflicts.set(previous.id, doc);
        conflicts.set(doc.id, previous);
      } else first.set(key, doc);
    }
    const entry = entries.get(doc.id);
    const date = entry?.date ?? doc.date;
    months.add(date.slice(0, 7));
    if (!date.startsWith(month)) return;
    const row = review(invoice, note, entry);
    rows.push(row);
    const side = invoice.kind === "sale" ? sale : purchase;
    side.count++;
    if (note) side.notes++;
    for (const key of ["subtotal", "tax", "cgst", "sgst", "igst", "unallocated"] as const)
      side[key] += row[key];
  }
  for (const invoice of books.invoices) {
    if (invoice.status !== "issued") continue;
    invoices.set(invoice.id, invoice);
    add(invoice);
  }
  for (const note of books.notes) {
    const invoice = invoices.get(note.invoiceId);
    if (invoice && !note.reversed) add(invoice, note);
  }
  for (const row of rows) {
    const other = conflicts.get(row.doc.id);
    if (other)
      row.flags.push({
        check: "Document",
        message: `Duplicate ${row.type.toLowerCase()} number this financial year. Compare ${other.number} dated ${other.date}.`,
      });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || a.doc.number.localeCompare(b.doc.number));
  const advances = advanceMovements(books, invoices, month, months);
  return { month, sale, purchase, rows, advances, months: [...months].sort().reverse() };
}

export function filterGst(rows: GstRow[], side: string, check: string, search: string) {
  const query = search.trim().toLowerCase();
  return rows.filter(
    ({ invoice, doc, flags, lines, place }) =>
      (!side || invoice.kind === side) &&
      (!check || flags.some((flag) => check === "any" || flag.check === check)) &&
      (!query ||
        [
          doc.number,
          invoice.number,
          invoice.reference,
          invoice.party.name,
          invoice.party.taxId,
          invoice.company.taxId,
          place,
        ].some((s) => s.toLowerCase().includes(query)) ||
        lines.some((l) => l.item?.hsn?.toLowerCase().includes(query))),
  );
}

export function gstCheckCounts(rows: readonly GstRow[]) {
  const counts = new Map<Check | "any", number>();
  for (const { flags } of rows) {
    if (!flags.length) continue;
    counts.set("any", (counts.get("any") ?? 0) + 1);
    // Both parties can have a GSTIN issue, but the register shows the document once.
    for (const check of new Set(flags.map((flag) => flag.check))) {
      counts.set(check, (counts.get(check) ?? 0) + 1);
    }
  }
  return counts;
}

export function gstCsvLine(cells: (string | bigint)[]) {
  return cells
    .map((cell) => {
      if (typeof cell === "bigint") return '"' + formatPaise(cell, "csv") + '"';
      const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(cell) ? "'" + cell : cell;
      return '"' + safe.replaceAll('"', '""') + '"';
    })
    .join(",");
}

export function gstCsv(rows: GstRow[]) {
  const output = [
    gstCsvLine([
      "Posting date",
      "Document date",
      "Register",
      "Type",
      "Number",
      "Original document",
      "Reference",
      "Company",
      "Company GSTIN",
      "Party",
      "Party GSTIN",
      "Place of supply",
      "Tax mode",
      "HSN / SAC",
      "Rates (%)",
      "Pre-tax (INR)",
      "CGST (INR)",
      "SGST (INR)",
      "IGST (INR)",
      "Unallocated (INR)",
      "Recorded tax (INR)",
      "Total (INR)",
      "Review flags",
    ]),
  ];
  for (const r of rows) {
    const { invoice: i, doc } = r;
    output.push(
      gstCsvLine([
        r.posted ? r.date : "",
        doc.date,
        i.kind === "sale" ? "Sales" : "Purchases",
        r.type,
        doc.number,
        r.note ? i.number : "",
        i.reference,
        i.company.name,
        i.company.taxId,
        i.party.name,
        i.party.taxId,
        r.place,
        r.mode,
        r.lines.map((l) => l.item?.hsn || "—").join(" | "),
        r.lines.map((l) => (l.item ? l.item.taxBps / 100 : "—")).join(" | "),
        r.subtotal,
        r.cgst,
        r.sgst,
        r.igst,
        r.unallocated,
        r.tax,
        r.total,
        r.flags.map((f) => f.message).join(" | "),
      ]),
    );
  }
  return "\ufeff" + output.join("\r\n");
}

export function gstAdvanceCsv(report: ReturnType<typeof gstReport>, companyTaxId: string) {
  if (!/^\d{4}-(?:0[1-9]|1[012])$/.test(report.month))
    throw new Error("Select one posting month for the workpaper.");
  const output = [
    gstCsvLine([
      "Posting month",
      "Review GSTIN",
      "Side",
      "Current party",
      "Current party GSTIN",
      "Advance ID",
      "Advance date",
      "Advance reference",
      "Movement ID",
      "Movement date",
      "Movement",
      "Book amount (INR)",
      "Method",
      "Movement reference",
      "Invoice or bill",
      "Document date",
      "Review only",
    ]),
  ];
  for (const group of report.advances) {
    for (const { advance, party, movement, label, invoice } of group.rows) {
      output.push(
        gstCsvLine([
          report.month,
          companyTaxId.trim().toUpperCase(),
          group.side,
          party?.name || advance.partyId,
          party?.taxId ?? "",
          advance.id,
          advance.date,
          advance.reference,
          movement.id,
          movement.date,
          label,
          BigInt(movement.amount),
          "method" in movement ? movement.method : "",
          movement.reference,
          invoice?.number ?? ("invoiceId" in movement ? movement.invoiceId : ""),
          invoice?.date ?? "",
          advance.kind === "sale"
            ? "Classify supply and verify invoices, refunds and prior declarations manually."
            : "Supplier activity only. No input tax credit assessed.",
        ]),
      );
    }
  }
  return "\ufeff" + output.join("\r\n");
}
