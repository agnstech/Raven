import type { gstReport, GstRow } from "./gst.ts";
import { gstWorkpapers } from "./gstWorkpapers.ts";
import { inspectGstin, gstStateCode } from "./gstin.ts";

type Papers = ReturnType<typeof gstWorkpapers>;
const supportedRates = new Set([25, 100, 150, 300, 500, 600, 750, 1200, 1800, 2800, 4000]);

function rateGroups(row: GstRow) {
  const groups = new Map<number, { base: bigint; tax: bigint }>();
  for (const line of row.lines) {
    const rate = line.item?.taxBps ?? 0;
    const entry = groups.get(rate) ?? { base: 0n, tax: 0n };
    entry.base += BigInt(line.subtotal ?? 0);
    entry.tax += BigInt(line.tax ?? 0);
    groups.set(rate, entry);
  }
  return [...groups].sort(([a], [b]) => a - b);
}
function checkDocument(row: GstRow) {
  const issues: string[] = [];
  const date = new Date(row.doc.date + "T00:00:00Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== row.doc.date)
    issues.push("Correct the document date.");
  if (!gstStateCode(row.place) || !["local", "interstate"].includes(row.invoice.taxMode ?? ""))
    issues.push("Confirm domestic supply and tax mode.");
  if (!/[a-z0-9]/i.test(row.doc.number))
    issues.push("Include a letter or digit in the document number.");
  const rates = rateGroups(row);
  if (
    rates.length > 1 &&
    row.invoice.taxMode === "local" &&
    (rates.some(([, item]) => item.tax % 2n !== 0n) || row.cgst !== row.sgst)
  )
    issues.push("Multiple rates need a verified component split by rate.");
  if (
    row.lines.some((line) => {
      const rate = line.item?.taxBps ?? 0;
      const base = line.subtotal ?? 0;
      const tax = line.tax ?? 0;
      return (
        !supportedRates.has(rate) ||
        base <= 0 ||
        tax < 0 ||
        !Number.isSafeInteger(base) ||
        !Number.isSafeInteger(tax) ||
        (BigInt(base) * BigInt(rate) + 5000n) / 10000n !== BigInt(tax)
      );
    })
  )
    issues.push("Check unsupported rates, line values or GST rounding.");
  if (
    !Number.isSafeInteger(row.doc.total) ||
    row.doc.total > 999999999999999 ||
    row.doc.tax <= 0 ||
    row.cgst + row.sgst + row.igst !== row.tax ||
    row.cgst - row.sgst > 1n ||
    row.sgst - row.cgst > 1n
  )
    issues.push("Verify document value and recorded tax components.");
  return issues;
}

function documentFields(row: GstRow) {
  // Credit notes carry positive amounts in their own section.
  const value = (paise: bigint) => Math.abs(Number(paise)) / 100;
  return {
    val: value(row.total),
    pos: gstStateCode(row.place),
    rchrg: "N",
    itms: rateGroups(row).map(([rate, item], index) => {
      const local = row.invoice.taxMode === "local";
      const central = local
        ? item.tax === BigInt(row.doc.tax)
          ? value(row.cgst)
          : value(item.tax / 2n)
        : 0;
      return {
        num: index + 1,
        itm_det: {
          rt: rate / 100,
          txval: value(item.base),
          iamt: local ? 0 : value(item.tax),
          camt: central,
          samt: local
            ? item.tax === BigInt(row.doc.tax)
              ? value(row.sgst)
              : value(item.tax / 2n)
            : 0,
          csamt: 0,
        },
      };
    }),
  };
}

export function gstr1Preparation(
  papers: Papers,
  advances: ReturnType<typeof gstReport>["advances"],
) {
  const blockers: string[] = [];
  if (inspectGstin(papers.gstin).kind !== "standard") blockers.push("Check the company GSTIN.");
  if (papers.salesGap) blockers.push("Reconcile sales and output tax with the ledger.");
  if (advances.some((group) => group.side === "Customer" && group.rows.length))
    blockers.push("Review customer movements in Advances. Advance reporting is unsupported.");
  const sales = papers.entries.filter((entry) => entry.row.invoice.kind === "sale");
  if (!sales.length) blockers.push("No sales or credit notes. Nil returns are unsupported.");
  const held = sales
    .map(({ row, reasons }) => ({
      row,
      reasons: [...reasons, ...checkDocument(row)],
    }))
    .filter((entry) => entry.reasons.length);
  if (held.length || blockers.length) return { held, blockers, draft: null };

  const recipients = new Map<string, GstRow[]>();
  for (const { row } of sales) {
    const id = row.invoice.party.taxId.toUpperCase();
    if (!recipients.has(id)) recipients.set(id, []);
    recipients.get(id)!.push(row);
  }
  const groups = [...recipients].sort(([a], [b]) => a.localeCompare(b));
  const formatDate = (row: GstRow) => row.doc.date.split("-").reverse().join("-");
  const draft = {
    preparationOnly: true,
    schemaVerified: false,
    scope:
      "Regular domestic B2B forward charge and registered credit notes only. Complete HSN and documents issued separately. Do not upload.",
    gstin: papers.gstin,
    fp: papers.month.slice(5) + papers.month.slice(0, 4),
    b2b: groups
      .map(([ctin, rows]) => ({
        ctin,
        inv: rows
          .filter((row) => !row.note)
          .map((row) => ({
            inum: row.doc.number,
            idt: formatDate(row),
            inv_typ: "R",
            ...documentFields(row),
          })),
      }))
      .filter((group) => group.inv.length),
    cdnr: groups
      .map(([ctin, rows]) => ({
        ctin,
        nt: rows
          .filter((row) => row.note)
          .map((row) => ({
            nt_num: row.doc.number,
            nt_dt: formatDate(row),
            ntty: "C",
            inv_typ: "R",
            ...documentFields(row),
          })),
      }))
      .filter((group) => group.nt.length),
  };
  return { held, blockers, draft };
}
