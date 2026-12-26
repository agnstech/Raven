type Reference = {
  invoiceId: string;
  kind: "irn" | "eway";
  number: string;
  date: string;
  ack?: string;
  validThrough?: string;
  vehicle?: string;
};
type Retired = { inactive: "cancelled" | "mistake"; reason: string };
export type PortalRecord = Reference & { id: string } & Partial<Retired>;
export type PortalCommand =
  | ({ type: "recordPortal" } & Reference)
  | ({ type: "retirePortal"; id: string } & Retired);
