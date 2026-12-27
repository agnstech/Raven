import type { Transport } from "./ewayTransport.ts";
import type { ShipmentAddresses } from "./ewayAddress.ts";

// The GST portal dates receipts in India regardless of the workstation's time zone.
export function indiaDate(daysAgo = 0) {
  return new Date(Date.now() + 330 * 60_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

type Reference = {
  invoiceId: string;
  kind: "irn" | "eway";
  number: string;
  date: string;
  ack?: string;
  validThrough?: string;
  vehicle?: string;
  transport?: Transport;
  movement?: ShipmentAddresses;
};
type Retired = { inactive: "cancelled" | "mistake"; reason: string };
export type PortalRecord = Reference & { id: string } & Partial<Retired>;
export type PortalCommand =
  | ({ type: "recordPortal" } & Reference)
  | ({ type: "retirePortal"; id: string } & Retired);
