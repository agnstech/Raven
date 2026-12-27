import { gstCsvLine, type gstReport, type GstRow } from "./gst.ts";

export const gstGuides = {
  "GSTR-1":
    "https://tutorial.gst.gov.in/userguide/returns/Creation_of_Outward_Supplies_Return_in_GSTR-1.htm",
  "GSTR-3B": "https://tutorial.gst.gov.in/userguide/returns/GSTR3B.htm",
};

const regularId = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/i;

function issues(row: GstRow, gstin: string) {
  const reasons = row.flags.map((flag) => flag.message);
  const { company, party, taxMode } = row.invoice;
  if (company.taxId.toUpperCase() !== gstin)
    reasons.push("Check the saved company GSTIN against the current registration.");
  if (company.taxId && company.taxId.toUpperCase() === party.taxId.toUpperCase())
    reasons.push("The company and contact have the same GSTIN. Verify the counterparty.");
  if (
    !row.flags.some((f) => f.check === "GSTIN") &&
    (!regularId.test(company.taxId) || !regularId.test(party.taxId))
  )
    reasons.push("Check both GSTINs. Only standard registration formats are supported.");
  if (row.place && !/^\d{2}\b/.test(row.place))
    reasons.push("Confirm the state code in the saved place of supply.");
  if (taxMode === "none" || row.lines.some((line) => !line.item?.taxBps))
    reasons.push("Classify zero-rate or untaxed lines separately. The whole document is held.");
  if (row.unallocated && !row.flags.some((f) => f.check === "Tax"))
    reasons.push("Check the tax mode and allocate the recorded GST.");
  if (
    row.note?.cgst !== undefined &&
    (row.note.cgst < 0 ||
      row.note.cgst > row.note.tax ||
      (taxMode !== "local" && row.note.cgst !== 0))
  )
    reasons.push("Check the local tax split on the return.");
  return reasons;
}

function group(label: string) {
  return { label, count: 0, subtotal: 0n, igst: 0n, cgst: 0n, sgst: 0n, unallocated: 0n, tax: 0n };
}

type GstGroup = ReturnType<typeof group>;

function add(group: GstGroup, row: GstRow) {
  group.count++;
  for (const key of ["subtotal", "igst", "cgst", "sgst", "unallocated", "tax"] as const)
    group[key] += row[key];
}

type Breakdown = { hsn: string; rate: number; subtotal: bigint; tax: bigint };

export function gstWorkpapers(report: ReturnType<typeof gstReport>, companyTaxId: string) {
  const { month, rows, sale, purchase } = report;
  if (!/^\d{4}-(?:0[1-9]|1[012])$/.test(month))
    throw new Error("Select one posting month for the workpaper.");
  const salesGap = sale.subtotal !== sale.ledgerBase || sale.tax !== sale.ledgerTax;
  const purchasesGap =
    purchase.subtotal !== purchase.ledgerBase || purchase.tax !== purchase.ledgerTax;
  const gstin = companyTaxId.trim().toUpperCase();
  const invoices = group("4A · B2B candidates");
  const credits = group("9B · Credit note candidates");
  const outward = group("3.1(a) · B2B candidates less credit notes");
  const inward = group("Books · Purchases less debit notes");
  const heldSales = group("Sales held for review");
  const heldPurchases = group("Purchases held for review");
  const codes = new Map<string, Breakdown>();
  const entries = rows.map((row) => {
    const sale = row.invoice.kind === "sale";
    const reasons = issues(row, gstin);
    const bucket = reasons.length
      ? sale
        ? heldSales
        : heldPurchases
      : sale
        ? row.note
          ? credits
          : invoices
        : inward;
    add(bucket, row);
    if (sale && !reasons.length) {
      add(outward, row);
      const sign = row.note ? -1n : 1n;
      for (const line of row.lines) {
        // The register checks line sums and HSNs before a document enters this group.
        const hsn = line.item!.hsn!.trim();
        const rate = line.item!.taxBps;
        const key = hsn + "/" + rate;
        const code = codes.get(key) ?? { hsn, rate, subtotal: 0n, tax: 0n };
        code.subtotal += sign * BigInt(line.subtotal!);
        code.tax += sign * BigInt(line.tax!);
        codes.set(key, code);
      }
    }
    return { row, reasons, bucket };
  });
  const breakdown = [...codes.values()].sort(
    (a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate,
  );
  const negativeOutward = [
    outward.subtotal,
    outward.igst,
    outward.cgst,
    outward.sgst,
    outward.tax,
  ].some((value) => value < 0n);
  return {
    gstin,
    month,
    negativeOutward,
    entries,
    breakdown,
    salesGap,
    purchasesGap,
    held: entries.filter((e) => e.reasons.length),
    gstr1: [invoices, credits, heldSales],
    gstr3b: [outward, inward, heldSales, heldPurchases],
  };
}

type Papers = ReturnType<typeof gstWorkpapers>;

export function sectionEntries(papers: Papers, section: GstGroup) {
  return papers.entries.filter(({ bucket, row, reasons }) =>
    section === papers.gstr3b[0]
      ? row.invoice.kind === "sale" && !reasons.length
      : bucket === section,
  );
}

export function codeSources(papers: Papers, code: Breakdown) {
  return papers.entries.flatMap(({ row, reasons }) => {
    if (row.invoice.kind !== "sale" || reasons.length) return [];
    const sign = row.note ? -1n : 1n;
    let subtotal = 0n;
    let tax = 0n;
    let count = 0;
    for (const line of row.lines) {
      if (line.item?.hsn?.trim() !== code.hsn || line.item.taxBps !== code.rate) continue;
      count++;
      subtotal += sign * BigInt(line.subtotal!);
      tax += sign * BigInt(line.tax!);
    }
    return count ? [{ row, count, subtotal, tax }] : [];
  });
}

export function hsnCsv(papers: Papers, codes: Breakdown[]) {
  const rows = [
    gstCsvLine([
      "Posting month",
      "Review GSTIN",
      "Scope",
      "HSN / SAC",
      "GST %",
      "Pre-tax INR",
      "GST INR",
    ]),
  ];
  for (const code of codes) {
    rows.push(
      gstCsvLine([
        papers.month,
        papers.gstin,
        (papers.salesGap ? "Sales differ from ledger. " : "") +
          "B2B candidates less credit notes. Held documents excluded.",
        code.hsn,
        String(code.rate / 100),
        code.subtotal,
        code.tax,
      ]),
    );
  }
  return "\ufeff" + rows.join("\r\n");
}

export function gstr1Csv(papers: Papers) {
  const output = [
    gstCsvLine([
      "Posting month",
      "Review GSTIN",
      "GSTR-1 workpaper",
      "Checks",
      "Saved GSTIN",
      "Customer",
      "Customer GSTIN",
      "Document",
      "Number",
      "Date",
      "Original invoice",
      "Place of supply",
      "Tax mode",
      "HSN / SAC",
      "GST %",
      "Line pre-tax INR",
      "Line GST INR",
      "Document pre-tax INR (once)",
      "IGST INR",
      "CGST INR",
      "SGST INR",
      "Unallocated INR",
      "Document GST INR",
      "Document total INR",
    ]),
  ];
  for (const { row, reasons, bucket } of papers.entries) {
    const { invoice, doc, note } = row;
    if (invoice.kind !== "sale") continue;
    const sign = note ? -1n : 1n;
    // Do not apportion odd tax paise across HSNs or repeat document amounts on every line.
    const lines = reasons.length ? [undefined] : row.lines;
    lines.forEach((line, index) => {
      output.push(
        gstCsvLine([
          papers.month,
          papers.gstin,
          bucket.label,
          (papers.salesGap ? "Sales differ from ledger. " : "") +
            (reasons.join(" | ") || "Verify registration, place, supply type and note treatment"),
          invoice.company.taxId,
          invoice.party.name,
          invoice.party.taxId,
          row.type,
          doc.number,
          doc.date,
          note ? invoice.number : "",
          row.place,
          row.mode,
          line?.item?.hsn?.trim() ?? "",
          line?.item ? String(line.item.taxBps / 100) : "",
          line?.subtotal == null ? "" : sign * BigInt(line.subtotal),
          line?.tax == null ? "" : sign * BigInt(line.tax),
          ...(index
            ? ["", "", "", "", "", "", ""]
            : [row.subtotal, row.igst, row.cgst, row.sgst, row.unallocated, row.tax, row.total]),
        ]),
      );
    });
  }
  return "\ufeff" + output.join("\r\n");
}

export function gstr3bCsv(papers: Papers) {
  const output = [
    gstCsvLine([
      "Posting month",
      "Review GSTIN",
      "GSTR-3B workpaper",
      "Documents",
      "Pre-tax INR",
      "IGST INR",
      "CGST INR",
      "SGST INR",
      "Unallocated INR",
      "Recorded GST INR",
      "Review only",
    ]),
  ];
  for (const group of papers.gstr3b) {
    output.push(
      gstCsvLine([
        papers.month,
        papers.gstin,
        group.label,
        String(group.count),
        group.subtotal,
        group.igst,
        group.cgst,
        group.sgst,
        group.unallocated,
        group.tax,
        (papers.salesGap || papers.purchasesGap ? "Register differs from ledger. " : "") +
          (papers.negativeOutward ? "Negative outward amounts need separate portal review. " : "") +
          "Partial book figures. Check held documents and special supplies. No ITC or payable calculation.",
      ]),
    );
  }
  return "\ufeff" + output.join("\r\n");
}

export function portalPaise(raw: string) {
  if (!/^-?\d{1,13}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.replace("-", "").split(".");
  return (
    (raw.startsWith("-") ? -1n : 1n) * (BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0")))
  );
}
