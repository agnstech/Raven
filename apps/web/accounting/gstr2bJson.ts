import { maxBytes2B, parse2B, template2B } from "./gstrMatch.ts";

// Document and counterparty summary fields from the published GSTR-2B response:
// https://developer.sandbox.co.in/api-reference/gst/compliance/endpoints/taxpayer/gstr-2b/document
type Record2B = Record<string, unknown>;
function invalid(): never {
  throw new Error(
    "Use complete GSTR-2B JSON with B2B invoice totals and supplier summaries, or prepare a CSV.",
  );
}
function object(value: unknown): Record2B {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record2B;
}
function list(value: unknown) {
  if (!Array.isArray(value) || !value.length) invalid();
  return value.map(object);
}
function field(value: unknown) {
  if (typeof value !== "string" || !value.trim() || /[\r\n\0]/.test(value)) invalid();
  return value;
}
function money(value: unknown) {
  if (typeof value !== "number" || !/^\d{1,13}(?:\.\d{1,2})?$/.test(String(value))) invalid();
  return value;
}
function quote(value: string | number) {
  return '"' + String(value).replaceAll('"', '""') + '"';
}
const amounts = ["txval", "igst", "cgst", "sgst", "cess"] as const;

export function parse2BJson(content: string, recipient: string, month: string) {
  if (new TextEncoder().encode(content).length > maxBytes2B) invalid();
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new Error("Invalid JSON. Open the complete, unzipped GSTR-2B file.");
  }
  const root = object(raw);
  const data = "data" in root ? object(root.data) : root;
  // Reject unknown envelopes and metadata, including split-file markers.
  if (root !== data && Object.keys(root).some((k) => !["data", "chksum"].includes(k))) invalid();
  const supported = ["gstin", "rtnprd", "gendt", "version", "itcsumm", "cpsumm", "docdata"];
  if (Object.keys(data).some((k) => !supported.includes(k))) invalid();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || data.rtnprd !== month.slice(5) + month.slice(0, 4))
    throw new Error("GSTR-2B return period differs from the selected month.");
  const docs = object(data.docdata);
  const lines = ["GSTIN," + quote(field(data.gstin)), template2B];
  const summaries = new Map<string, Record2B>();
  function key(row: Record2B) {
    if (!/^(0[1-9]|1[0-2])\d{4}$/.test(field(row.supprd))) invalid();
    return field(row.ctin) + "/" + field(row.supprd);
  }
  for (const summary of list(object(data.cpsumm).b2b)) {
    if (summaries.has(key(summary))) invalid();
    summaries.set(key(summary), summary);
  }
  let unavailable = 0;
  for (const supplier of list(docs.b2b)) {
    const summary = summaries.get(key(supplier));
    const invoices = list(supplier.inv);
    if (!summary || summary.ttldocs !== invoices.length)
      throw new Error("Incomplete B2B statement. Check supplier invoice counts.");
    summaries.delete(key(supplier));
    const totals = amounts.map(() => 0n);
    for (const inv of invoices) {
      if (inv.typ !== "R" || inv.rev !== "N")
        throw new Error(
          "JSON requires all B2B invoices to be regular and forward charge. Prepare a filtered CSV.",
        );
      if (inv.itcavl === "N") unavailable++;
      else if (inv.itcavl !== "Y") invalid();
      const values = amounts.map((name, i) => {
        const value = money(inv[name]);
        totals[i] = totals[i]! + BigInt(Math.round(value * 100));
        return value;
      });
      lines.push(
        [
          field(supplier.ctin),
          supplier.trdnm == null ? "" : field(supplier.trdnm),
          field(inv.inum),
          field(inv.dt),
          money(inv.val),
          ...values,
        ]
          .map(quote)
          .join(","),
      );
      if (lines.length > 20002) invalid();
    }
    if (amounts.some((name, i) => totals[i] !== BigInt(Math.round(money(summary[name]) * 100))))
      throw new Error("B2B tax or taxable values differ from the supplier summary.");
  }
  if (summaries.size) invalid();
  const omitted = Object.keys(docs).filter((k) => k !== "b2b");
  return {
    rows: parse2B(lines.join("\n"), recipient),
    warning:
      "B2B invoice values only. Tax totals do not establish ITC eligibility." +
      (unavailable ? " Includes " + unavailable + " marked ITC unavailable." : "") +
      (omitted.length ? " Excluded sections: " + omitted.join(", ") + "." : ""),
  };
}
