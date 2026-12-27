// Local invoice checks never establish registration or portal status.
type GstCapabilities = Readonly<{
  lookupGstin: boolean;
  generateIrn: boolean;
  generateEwayBill: boolean;
}>;

const offline: GstCapabilities = {
  lookupGstin: false,
  generateIrn: false,
  generateEwayBill: false,
};

const portals = [
  {
    capability: "lookupGstin",
    label: "Search GSTIN",
    href: "https://services.gst.gov.in/services/searchtp",
  },
  {
    capability: "generateIrn",
    label: "E-invoice",
    href: "https://einvoice.gst.gov.in/",
  },
  {
    capability: "generateEwayBill",
    label: "E-way bill",
    href: "https://ewaybillgst.gov.in/",
  },
] as const;

export function manualGstPortals(capabilities: GstCapabilities = offline) {
  return portals.filter(({ capability }) => !capabilities[capability]);
}
