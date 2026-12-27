import { today, totals, type Invoice } from "./books.ts";
import { gstStateCode, inspectGstin } from "./gstin.ts";
import { isHsnCode } from "./inventory.ts";
import { eligible, modes } from "./ewayTransport.ts";
import type { PortalRecord } from "./portal.ts";

// A recorded number, even an expired one, rules out creating another bill here.
// An invoice can have several consignments, each with its own validity.
export function dispatchReview(
  invoice: Invoice,
  records: PortalRecord[],
  sellerGstin: string,
  currentDate: string,
) {
  const irn = records.find((r) => r.kind === "irn" && !r.inactive);
  const bills = records.filter((r) => r.kind === "eway" && !r.inactive);
  const history = records.filter((r) => r.inactive);
  const latestBill = bills.reduce<PortalRecord | undefined>(
    (latest, bill) => (!latest || bill.date >= latest.date ? bill : latest),
    undefined,
  );
  const expiring = bills.find((bill) => bill.validThrough === currentDate);
  const active = bills.find((bill) => bill.validThrough && bill.validThrough >= currentDate);
  const expired = bills.find((bill) => bill.validThrough && bill.validThrough < currentDate);
  function stage() {
    if (invoice.kind !== "sale" || invoice.status !== "issued" || bills.length) return;
    if (!irn) return "No IRN";
    if (!eligible(invoice.date)) return "Check invoice date";
    if (invoice.company.taxId !== sellerGstin || inspectGstin(sellerGstin).kind !== "standard")
      return "Check seller GSTIN";
    if (invoice.shipTo?.trim() && invoice.shipTo.trim() !== invoice.party.address.trim())
      return "Review delivery";
    return "Ready for transport";
  }
  return { irn, bills, history, latestBill, active, expiring, expired, stage: stage() };
}

// Addresses are free text. Look for a PIN without guessing the locality or state.
function hasPin(address: string) {
  const pin = /\b[1-9]\d{2}[ -]?\d{3}\b/;
  return pin.test(address) && address.replace(pin, "").trim().length > 0;
}

function lineNumbers(lines: number[]) {
  if (lines.length === 1) return `line ${lines[0]}`;
  return "lines " + lines.slice(0, 3).join(", ") + (lines.length > 3 ? "…" : "");
}

export function portalChecks(invoice: Invoice): string[] {
  if (invoice.kind !== "sale" || invoice.status !== "issued") return [];

  const { company, party, date, taxMode, items } = invoice;
  const warnings: string[] = [];
  const seller = inspectGstin(company.taxId);
  const buyer = inspectGstin(party.taxId);
  for (const [role, details, gstin] of [
    ["Seller", company, seller],
    ["Buyer", party, buyer],
  ] as const) {
    if (gstin.kind === "empty")
      warnings.push(`${role} GSTIN missing. Confirm registration for B2B reporting.`);
    else if (gstin.kind !== "standard") warnings.push(`${role} GSTIN — ${gstin.message}`);
    if (!details.name.trim()) warnings.push(`Confirm the ${role.toLowerCase()} legal name.`);
    if (!hasPin(details.address))
      warnings.push(`Check the ${role.toLowerCase()} address, locality and six-digit PIN.`);
  }
  if (
    seller.kind === "standard" &&
    company.taxId.trim().toUpperCase() === party.taxId.trim().toUpperCase()
  )
    warnings.push("Seller and buyer have the same GSTIN. Check the buyer registration.");
  if (invoice.shipTo?.trim() && !hasPin(invoice.shipTo))
    warnings.push("Check the ship-to address, locality and six-digit PIN.");

  if (!/^[a-z1-9][a-z0-9/-]{0,15}$/i.test(invoice.number))
    warnings.push(
      "Check the invoice number. Use up to 16 letters, digits, / or - and start with a letter or 1–9.",
    );
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date.startsWith("0000") ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    date > today()
  )
    warnings.push("Check the invoice date. Use a valid date no later than today.");

  const place = gstStateCode(invoice.placeOfSupply ?? "");
  if (!place) warnings.push("Confirm the domestic place of supply and its state code.");
  else if (
    seller.kind === "standard" &&
    (taxMode === "local" || taxMode === "interstate") &&
    (place === seller.stateCode) !== (taxMode === "local")
  )
    warnings.push(
      "Check the tax mode against the seller state and place of supply, including any exceptions.",
    );
  if (!taxMode) warnings.push("Confirm the missing tax mode.");
  if (taxMode === "none" && (invoice.tax !== 0 || items.some((item) => item.taxBps !== 0)))
    warnings.push("Check tax and rates recorded on a no-tax invoice.");

  if (!items.length) return [...warnings, "Check the missing invoice lines."];
  const codes: number[] = [];
  const units: number[] = [];
  items.forEach((item, index) => {
    const code = item.hsn?.trim() ?? "";
    if (!isHsnCode(code)) codes.push(index + 1);
    // Chapter 99 covers services, where a goods unit is optional.
    if (!code.startsWith("99") && !/^[a-z]{3}$/i.test(item.unit?.trim() ?? ""))
      units.push(index + 1);
  });
  if (codes.length) warnings.push(`Check HSN/SAC (4, 6 or 8 digits) on ${lineNumbers(codes)}.`);
  if (units.length)
    warnings.push(`Check the three-letter unit code (UQC) for goods on ${lineNumbers(units)}.`);
  try {
    const computed = totals(items);
    if (
      computed.subtotal !== invoice.subtotal ||
      computed.tax !== invoice.tax ||
      computed.total !== invoice.total
    )
      warnings.push("Reconcile the invoice lines with the subtotal, tax and total.");
  } catch {
    warnings.push("Check line quantities, prices and tax rates before comparing totals.");
  }
  return warnings;
}

export const routes = [
  "Regular",
  "Bill To / Ship To",
  "Bill From / Dispatch From",
  "Combination",
] as const;
export const unknownDispatch = "Not recorded";
type Dispatch = Pick<PortalRecord, "movement" | "vehicle" | "transport">;

export function dispatchFields({ movement, vehicle, transport }: Dispatch) {
  const ship = movement?.shipTo || movement?.shipToOnIrn;
  const route =
    movement || transport
      ? routes[movement?.dispatchFrom ? (ship ? 3 : 2) : ship ? 1 : 0]
      : unknownDispatch;
  return {
    Movement: route,
    Mode: transport ? modes[transport.mode] : unknownDispatch,
    Vehicle: vehicle || transport?.vehicle || "",
    "Vehicle type":
      transport?.vehicleType === "O"
        ? "Over-dimensional"
        : transport?.vehicleType === "R"
          ? "Regular"
          : "",
    Transporter: transport?.transporterName ?? "",
    "Transporter ID": transport?.transporterId ?? "",
    Distance: transport
      ? transport.distance === 0
        ? "Automatic"
        : transport.distance + " km"
      : "",
    "Transport document": transport?.documentNo ?? "",
    "Document date": transport?.documentDate ?? "",
  };
}

export function matchesDispatch(record: Dispatch, route: string, mode: string, term: string) {
  const fields = dispatchFields(record);
  if ((route && fields.Movement !== route) || (mode && fields.Mode !== mode)) return false;
  const compact = (value: string) => value.toLowerCase().replace(/[ -]/g, "");
  const needle = compact(term);
  return (
    !term ||
    (!!needle && compact(fields.Vehicle).includes(needle)) ||
    [fields.Transporter, fields["Transporter ID"], fields["Transport document"]].some((value) =>
      value.toLowerCase().includes(term.toLowerCase()),
    )
  );
}
