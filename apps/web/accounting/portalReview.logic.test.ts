import { expect, it } from "vite-plus/test";
import { defaultTemplate, emptyDetails, type Invoice } from "./books.ts";
import { indiaDate, type PortalRecord } from "./portal.ts";
import { dispatchFields, matchesDispatch, dispatchReview, portalChecks } from "./portalReview.ts";

const goods = {
  description: "Parts",
  hsn: "8708",
  unit: "pcs",
  quantity: 3,
  rate: 13,
  taxBps: 500,
};
const service = { description: "Design", hsn: "998391", quantity: 1, rate: 10, taxBps: 500 };
const invoice: Invoice = {
  id: "sale",
  number: "inv/25-01",
  date: "2025-08-01",
  dueDate: "2025-08-31",
  status: "issued",
  kind: "sale",
  paid: 0,
  reference: "",
  notes: "",
  partyId: "buyer",
  company: {
    ...emptyDetails,
    id: "seller",
    name: "Example Parts",
    prefix: "INV",
    taxId: "27AAACA1234A1ZK",
    address: "1 Example Lane, Pune 411001",
    template: defaultTemplate,
  },
  party: {
    ...emptyDetails,
    id: "buyer",
    name: "Example Buyer",
    role: "customer",
    taxId: "29AAACB2345B1Z7",
    address: "2 Example Road, Bengaluru 560 001",
  },
  taxMode: "local",
  placeOfSupply: "Maharashtra",
  items: [goods, service],
  subtotal: 49,
  tax: 3,
  total: 52,
};

it("uses seller and supply states independently of the buyer and rounds tax per line", () => {
  expect(portalChecks(invoice)).toEqual([]);
  const otherState = { ...invoice, placeOfSupply: "29 Karnataka" };
  expect(portalChecks(otherState)).toEqual([expect.stringMatching(/tax mode/i)]);
  expect(portalChecks({ ...otherState, taxMode: "interstate" })).toEqual([]);
  expect(portalChecks({ ...invoice, placeOfSupply: "27 Karnataka" })).toEqual([
    expect.stringMatching(/place of supply/i),
  ]);
});

it("flags a shared GSTIN, missing registration and checksum errors without inferring tax from bad IDs", () => {
  const party = { ...invoice.party, taxId: invoice.company.taxId.toLowerCase() };
  expect(portalChecks({ ...invoice, party })).toEqual([expect.stringMatching(/same GSTIN/i)]);
  const issues = portalChecks({
    ...invoice,
    company: { ...invoice.company, taxId: "27AAACA1234A1ZX", address: "" },
    party: { ...party, taxId: "", address: "Bengaluru" },
    shipTo: "Pune 41100",
    taxMode: "interstate",
  });
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/seller GSTIN.*checksum/i),
      expect.stringMatching(/buyer GSTIN missing/i),
      expect.stringMatching(/seller address/i),
      expect.stringMatching(/buyer address/i),
      expect.stringMatching(/ship-to.*PIN/i),
    ]),
  );
  expect(issues.join(" ")).not.toMatch(/tax mode/i);
});

it("reviews invoice numbers and dates only for issued sales", () => {
  const bad = { ...invoice, number: "0/INV", date: "2025-02-29" };
  expect(portalChecks(bad)).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/invoice number/i),
      expect.stringMatching(/invoice date/i),
    ]),
  );
  expect(
    portalChecks({ ...invoice, number: "INV-1234567890123", date: "9999-01-01" }),
  ).toHaveLength(2);
  expect(portalChecks({ ...bad, kind: "purchase" })).toEqual([]);
  expect(portalChecks({ ...bad, status: "draft" })).toEqual([]);
  expect(portalChecks({ ...bad, status: "void" })).toEqual([]);
});

it("leaves special registrations for review and accepts a consistent zero-tax sale", () => {
  const sale: Invoice = {
    ...invoice,
    taxMode: "none",
    items: [{ ...goods, hsn: "87081010", taxBps: 0 }],
    subtotal: 39,
    tax: 0,
    total: 39,
  };
  expect(portalChecks(sale)).toEqual([]);
  const party = { ...sale.party, taxId: "29ABCD12345E1Z7" };
  expect(portalChecks({ ...sale, party })).toEqual([expect.stringMatching(/buyer GSTIN.*review/i)]);
  delete sale.taxMode;
  delete sale.placeOfSupply;
  expect(portalChecks(sale)).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/tax mode/i),
      expect.stringMatching(/place of supply/i),
    ]),
  );
});

it("locates missing or malformed codes and units without requiring goods units for services", () => {
  const issues = portalChecks({
    ...invoice,
    items: [{ ...goods, unit: "pieces" }, service, { ...goods, hsn: "8708X", unit: "" }],
    subtotal: 88,
    tax: 5,
    total: 93,
  });
  expect(issues).toEqual([
    expect.stringMatching(/HSN\/SAC.*line 3/),
    expect.stringMatching(/UQC.*lines 1, 3/),
  ]);
});

it("surfaces no-tax conflicts, inconsistent saved amounts and unusable lines without throwing", () => {
  expect(portalChecks({ ...invoice, taxMode: "none" })).toEqual([expect.stringMatching(/no-tax/i)]);
  expect(portalChecks({ ...invoice, tax: 2, total: 51 })).toEqual([
    expect.stringMatching(/reconcile/i),
  ]);
  expect(portalChecks({ ...invoice, items: [{ ...goods, quantity: -1 }] })).toEqual([
    expect.stringMatching(/quantities/i),
  ]);
  expect(portalChecks({ ...invoice, items: [] })).toEqual([
    expect.stringMatching(/missing.*lines/i),
  ]);
});

const currentDate = indiaDate();
const sale = { ...invoice, date: indiaDate(3) };
const seller = sale.company.taxId;
const irn: PortalRecord = {
  invoiceId: sale.id,
  id: "irn",
  kind: "irn",
  number: "a".repeat(64),
  date: sale.date,
};
const bill: PortalRecord = {
  invoiceId: sale.id,
  id: "bill",
  kind: "eway",
  number: "123456789012",
  date: indiaDate(2),
  validThrough: currentDate,
};

it("keeps retired references in history and requires a live IRN for transport", () => {
  const history: PortalRecord[] = [
    { ...irn, id: "old", inactive: "mistake" },
    { ...bill, inactive: "cancelled" },
  ];
  const review = dispatchReview(sale, history, seller, currentDate);
  expect(review.history).toEqual(history);
  expect(review.irn).toBeUndefined();
  expect(review.bills).toEqual([]);
  expect(review.stage).toBe("No IRN");
  const restored = dispatchReview(sale, [...history, irn], seller, currentDate);
  expect(restored.irn).toEqual(irn);
  expect(restored.stage).toBe("Ready for transport");
});

it("blocks another bill even when the only recorded bill has expired", () => {
  const expired = { ...bill, validThrough: indiaDate(1) };
  const review = dispatchReview(sale, [irn, expired], seller, currentDate);
  expect(review.expired).toEqual(expired);
  expect(review.active).toBeUndefined();
  expect(review.expiring).toBeUndefined();
  expect(review.stage).toBeUndefined();
});

it("counts today as active and tracks validity independently of the latest bill", () => {
  const expired = {
    ...bill,
    id: "later",
    number: "123456789013",
    date: indiaDate(1),
    validThrough: indiaDate(1),
  };
  const review = dispatchReview(sale, [irn, expired, bill], seller, currentDate);
  expect(review.latestBill).toEqual(expired);
  expect(review.active).toEqual(bill);
  expect(review.expiring).toEqual(bill);
  expect(review.expired).toEqual(expired);
  expect(review.stage).toBeUndefined();
});

it("requires delivery review only for a distinct ship-to address", () => {
  const delivery = { ...sale, shipTo: "Warehouse, Pune 411001" };
  expect(dispatchReview(delivery, [irn], seller, currentDate).stage).toBe("Review delivery");
  const same = { ...sale, shipTo: ` ${sale.party.address} ` };
  expect(dispatchReview(same, [irn], seller, currentDate).stage).toBe("Ready for transport");
});

it("flags a changed seller and a matching seller with an invalid GSTIN", () => {
  const taxId = "27AAACA1234A1ZX";
  const invalid = { ...sale, company: { ...sale.company, taxId } };
  expect(dispatchReview(sale, [irn], sale.party.taxId, currentDate).stage).toBe(
    "Check seller GSTIN",
  );
  expect(dispatchReview(invalid, [irn], taxId, currentDate).stage).toBe("Check seller GSTIN");
});

it("keeps dispatch criteria on one consignment and leaves legacy records unknown", () => {
  const transport = {
    mode: "1",
    distance: 0,
    transporterName: "North Freight",
    transporterId: "AB12",
  } as const;
  const road = { vehicle: "KA-01 AB 1234", transport };
  const rail = { movement: { shipToOnIrn: true }, transport: { mode: "2", distance: 50 } } as const;
  expect(dispatchFields({ vehicle: road.vehicle })).toMatchObject({
    Movement: "Not recorded",
    Mode: "Not recorded",
  });
  expect(dispatchFields(road)).toMatchObject({
    Movement: "Regular",
    Mode: "Road",
    Distance: "Automatic",
  });
  expect([road, rail].some((r) => matchesDispatch(r, "Bill To / Ship To", "Road", ""))).toBe(false);
  expect(matchesDispatch(rail, "Bill To / Ship To", "Rail", "")).toBe(true);
  for (const term of ["ka01ab", "north", "ab12"])
    expect(matchesDispatch(road, "", "Road", term)).toBe(true);
  const dispatchFrom = {
    name: "Depot",
    address1: "Road",
    location: "Delhi",
    pin: "110001",
    state: "07",
  };
  expect(dispatchFields({ movement: { dispatchFrom } }).Movement).toBe("Bill From / Dispatch From");
  expect(dispatchFields({ movement: { dispatchFrom, shipToOnIrn: true } }).Movement).toBe(
    "Combination",
  );
});
