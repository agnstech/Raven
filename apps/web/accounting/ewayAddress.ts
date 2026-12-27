import { gstStates } from "./gstin.ts";

export const addressStates = gstStates.toSorted((a, b) => a.name.localeCompare(b.name, "en"));

export type ShipmentAddress = {
  name?: string;
  address1: string;
  address2?: string;
  location: string;
  pin: string;
  state: string;
};

export type ShipmentAddresses = {
  dispatchFrom?: ShipmentAddress & { name: string };
  shipTo?: ShipmentAddress;
  shipToOnIrn?: true;
};

function addressFields(input: unknown, label: "Dispatch" | "Ship-to") {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error(`${label} address is incomplete.`);
  const fields = input as Record<string, unknown>;

  function text(key: string, title: string, min = 3, optional = false) {
    const value = fields[key];
    if (optional && (value === undefined || value === "")) return "";
    if (typeof value !== "string" || /["\p{Cs}\p{Cc}\u2028\u2029]/u.test(value))
      throw new Error(
        `Enter the ${label.toLowerCase()} ${title} on one line without double quotes.`,
      );
    const cleaned = value.trim();
    if (optional && !cleaned) return "";
    if (cleaned.length < min || cleaned.length > 100)
      throw new Error(`${label} ${title} must contain ${min} to 100 characters.`);
    return cleaned;
  }

  const address1 = text("address1", "address line 1", label === "Dispatch" ? 1 : 3);
  const address2 = text("address2", "address line 2", 3, true);
  const location = text("location", "locality");
  const { pin, state } = fields;
  // The IRP checks the exact PIN/state pair against its current master.
  // State borders can share PIN prefixes, so a prefix alone cannot decide the state.
  if (typeof pin !== "string" || !/^[1-9]\d{5}$/.test(pin) || (pin === "999999" && state !== "97"))
    throw new Error(`Enter a six-digit domestic PIN for the ${label.toLowerCase()} address.`);
  if (typeof state !== "string" || !addressStates.some(({ code }) => code === state))
    throw new Error(`Choose a state or union territory for the ${label.toLowerCase()} address.`);
  return { address: { address1, ...(address2 && { address2 }), location, pin, state }, text };
}

// The IRP requires the actual distance for a same-PIN movement. Addresses
// omitted from the request are held by the IRP and cannot be inferred here.
export function validateMovementDistance(
  { dispatchFrom, shipTo }: ShipmentAddresses,
  distance: number,
) {
  if (
    dispatchFrom &&
    dispatchFrom.pin === shipTo?.pin &&
    (!Number.isInteger(distance) || distance < 1 || distance > 100)
  )
    throw new Error(
      "Dispatch and delivery have the same PIN. Enter the actual distance from 1 to 100 km.",
    );
}

// Validate only the address portion of an e-way request. The provider accepts
// a dispatch name (DispDtls.Nm), but no name in the current ExpShipDtls.
export function validateAddresses(
  input: { dispatchFrom?: unknown; shipTo?: unknown; shipToOnIrn?: unknown },
  invoiceShipTo: string | undefined,
  buyerAddress: string,
): ShipmentAddresses {
  const { dispatchFrom, shipTo, shipToOnIrn } = input;
  const distinct = invoiceShipTo?.trim() && invoiceShipTo.trim() !== buyerAddress.trim();
  if (shipToOnIrn !== undefined && typeof shipToOnIrn !== "boolean")
    throw new Error("Confirm whether the IRN already includes the ship-to address.");
  if (shipToOnIrn && shipTo !== undefined)
    throw new Error("Use the ship-to address on the IRN or provide a new address. Choose one.");
  if (shipToOnIrn && !distinct)
    throw new Error("This invoice has no separate ship-to address to confirm.");
  if (distinct && !shipToOnIrn && shipTo === undefined)
    throw new Error("Confirm the ship-to address is on the IRN or enter the delivery details.");

  const result: ShipmentAddresses = {};
  if (dispatchFrom !== undefined) {
    const { address, text } = addressFields(dispatchFrom, "Dispatch");
    result.dispatchFrom = { ...address, name: text("name", "name") };
  }
  if (shipTo !== undefined) result.shipTo = addressFields(shipTo, "Ship-to").address;
  if (shipToOnIrn) result.shipToOnIrn = true;
  return result;
}
