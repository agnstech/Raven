import { gstStateCode } from "./gstin";
import { validateAddresses, type ShipmentAddress } from "./ewayAddress";
import type { Invoice } from "./books";

// Keep unfamiliar text intact. Only split an explicit trailing PIN, state and locality.
export function addressDraft(raw: string): ShipmentAddress {
  const value = raw.trim().replace(/[\r\n]+/g, ", ");
  const pin = /\b([1-9]\d{2})[ -]?(\d{3})$/.exec(value);
  const parts = value
    .slice(0, pin?.index)
    .replace(/[ ,–-]+$/, "")
    .split(/\s*,\s*/);
  const state = parts.length > 1 ? gstStateCode(parts.at(-1)!) : "";
  if (state) parts.pop();
  const location = state && parts.length > 1 ? parts.pop()! : "";
  return { address1: parts.join(", "), location, state, pin: pin ? pin[1]! + pin[2]! : "" };
}

export function prepareMovement(
  data: FormData,
  invoice: Pick<Invoice, "shipTo"> & { party: { address: string } },
) {
  const read = (prefix: string) => {
    const value = (key: string) => String(data.get(prefix + "." + key) ?? "");
    return {
      ...(prefix === "dispatchFrom" && { name: value("name") }),
      address1: value("address1"),
      address2: value("address2"),
      location: value("location"),
      pin: value("pin"),
      state: value("state"),
    };
  };
  const type = data.get("movement");
  if (type !== "regular" && type !== "dispatch" && type !== "ship" && type !== "both")
    throw new Error("Select a transaction type.");
  const dispatch = type === "dispatch" || type === "both";
  const ship = type === "ship" || type === "both";
  return validateAddresses(
    {
      ...(dispatch && { dispatchFrom: read("dispatchFrom") }),
      ...(ship && (data.has("shipToOnIrn") ? { shipToOnIrn: true } : { shipTo: read("shipTo") })),
    },
    invoice.shipTo,
    invoice.party.address,
  );
}
