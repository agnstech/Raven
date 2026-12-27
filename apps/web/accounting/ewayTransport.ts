import { inspectGstin } from "./gstin.ts";
import { indiaDate } from "./portal.ts";

export const modes = { "1": "Road", "2": "Rail", "3": "Air", "4": "Ship" } as const;
export type Mode = keyof typeof modes;
export type Transport = {
  mode: Mode;
  distance: number;
  vehicle?: string;
  vehicleType?: "R" | "O";
  transporterId?: string;
  transporterName?: string;
  documentNo?: string;
  documentDate?: string;
};

function validDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function eligible(date: string) {
  return validDate(date) && date >= indiaDate(180) && date <= indiaDate();
}

export const dateWarning =
  "The invoice must be dated today or within the previous 180 days in India.";

export function prepareTransport(data: FormData, mode: Mode, invoiceDate: string): Transport {
  function field(name: string, label: string, limit: number) {
    const raw = data.get(name) ?? "";
    if (typeof raw !== "string" || /\p{Cc}/u.test(raw) || raw.length > limit)
      throw new Error(`Check the ${label}. Use up to ${limit} characters on one line.`);
    return raw.trim();
  }

  if (!eligible(invoiceDate)) throw new Error(dateWarning);
  if (!Object.hasOwn(modes, mode)) throw new Error("Choose road, rail, air or ship.");
  const distance = data.get("distance");
  if (typeof distance !== "string" || !/^\d+$/.test(distance) || Number(distance) > 4000)
    throw new Error("Choose automatic distance or enter a whole number from 1 to 4,000 km.");

  const details: Transport = { mode, distance: Number(distance) };
  const vehicle = field("vehicle", "vehicle number", 32).toUpperCase().replace(/[ -]/g, "");
  if (mode === "1") {
    if (!/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{6,15}$/.test(vehicle))
      throw new Error(
        "Enter a vehicle number with 6 to 15 letters and digits, such as KA01AB1234.",
      );
    const vehicleType = data.get("vehicleType") ?? "R";
    if (vehicleType !== "R" && vehicleType !== "O")
      throw new Error("Choose regular or over-dimensional transport.");
    details.vehicle = vehicle;
    details.vehicleType = vehicleType;
  } else if (vehicle || data.has("vehicleType")) {
    throw new Error("Vehicle details apply only to road transport.");
  }

  const transporterId = field("transporterId", "transporter GSTIN", 15).toUpperCase();
  if (transporterId && inspectGstin(transporterId).kind !== "standard")
    throw new Error("Enter a valid transporter GSTIN.");
  if (transporterId) details.transporterId = transporterId;
  const transporterName = field("transporterName", "transporter name", 100);
  if (transporterName && (transporterName.length < 3 || transporterName.includes('"')))
    throw new Error("Enter a transporter name of 3 to 100 characters without double quotes.");
  if (transporterName) details.transporterName = transporterName;

  if (mode !== "1" || data.has("documentNo") || data.has("documentDate")) {
    const documentNo = field("documentNo", "transport document number", 15);
    const documentDate = field("documentDate", "transport document date", 10);
    if (!documentNo || !documentDate)
      throw new Error("Enter both the transport document number and date.");
    if (!/^[A-Za-z0-9/-]+$/.test(documentNo))
      throw new Error("Use letters, digits, slashes or hyphens in the transport document number.");
    if (!validDate(documentDate) || documentDate < invoiceDate || documentDate > indiaDate())
      throw new Error("Choose a document date between the invoice date and today.");
    details.documentNo = documentNo;
    details.documentDate = documentDate;
  }
  return details;
}
