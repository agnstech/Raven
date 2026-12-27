import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { prepareIrn } from "../irnRequest.ts";
import { generateIrn } from "./gst/gstinApi.ts";
import { defaultTemplate, emptyDetails, type Invoice } from "../books.ts";
const seller = "27AAACA1234A1ZK";
const item = { description: "Parts", hsn: "8708", unit: "pcs", quantity: 1, rate: 10, taxBps: 500 };
const i: Invoice = {
  id: "sale",
  kind: "sale",
  status: "issued",
  number: "INV-01",
  date: "2025-08-01",
  dueDate: "2025-08-02",
  partyId: "buyer",
  notes: "",
  reference: "",
  paid: 0,
  company: {
    ...emptyDetails,
    id: "seller",
    prefix: "INV",
    name: "Example Parts",
    address: "1 Example Lane, Pune 411001",
    taxId: seller,
    template: defaultTemplate,
  },
  party: {
    ...emptyDetails,
    id: "buyer",
    role: "customer",
    name: "Example Buyer",
    address: "2 Example Road, Bengaluru 560 001",
    taxId: "29AAACB2345B1Z7",
  },
  placeOfSupply: "Karnataka",
  taxMode: "interstate",
  items: [item, item],
  subtotal: 20,
  tax: 2,
  total: 22,
};
function build(invoice = i) {
  return prepareIrn(invoice, seller, "Pune", "Bengaluru");
}
NodeTest.test("INV-01 uses the issued amounts and cumulative local split", () => {
  const { payload: p } = build();
  NodeAssert.equal(p.BuyerDtls.Pin, 560001);
  NodeAssert.equal(p.DocDtls.Dt, "01/08/2025");
  NodeAssert.equal(p.ValDtls.IgstVal, 0.02);
  NodeAssert.equal(p.ItemList[0]?.Unit, "PCS");
  const local = build({ ...i, taxMode: "local", placeOfSupply: "Maharashtra" }).payload;
  NodeAssert.deepEqual(
    local.ItemList.map((x) => x.CgstAmt),
    [0, 0.01],
  );
  NodeAssert.equal(local.ValDtls.SgstVal, 0.01);
});
NodeTest.test("preflight blocks mismatches and unsupported supplies", () => {
  for (const patch of [
    { total: 23 },
    { status: "draft" },
    { shipTo: "Another street 411001" },
    { taxMode: "local" },
    { number: "0" },
  ] as Partial<Invoice>[])
    NodeAssert.throws(() => build({ ...i, ...patch }));
  NodeAssert.throws(() => prepareIrn(i, seller, "", "Bengaluru"));
});
NodeTest.test(
  "provider uses documented credentials and preserves signed evidence, rejecting samples",
  async () => {
    const details = { ...build(), username: "example", password: "dummy" };
    const result = {
      success: true,
      irn: "a".repeat(64),
      doc_no: details.payload.DocDtls.No,
      ack_no: "112010012345678",
      ack_date: "23/10/2026 10:00:00",
      already_existed: true,
      qr_code_image: "signed-qr",
      signed_invoice: "signed-invoice",
    };
    const signal = new AbortController().signal;
    const receipt = await generateIrn("example", details, signal, async (url, init) => {
      NodeAssert.equal(url, "https://www.gstinapi.in/v1/einvoice");
      NodeAssert.deepEqual(JSON.parse(String(init?.body)), {
        ...build(),
        einv_username: "example",
        password: "dummy",
      });
      return Response.json(result);
    });
    NodeAssert.equal(receipt.signedQr, result.qr_code_image);
    NodeAssert.equal(receipt.existing, true);
    for (const patch of [
      { doc_no: "DIFFERENT" },
      { test_mode: true },
      { qr_code_image: null },
      { irn: "bad" },
    ])
      await NodeAssert.rejects(
        generateIrn("example", details, signal, async () => Response.json({ ...result, ...patch })),
      );
  },
);

import { LocalAccess } from "./access.ts";
import { gstService } from "./gst/service.ts";
import { changeEway } from "./gst/gstinApi.ts";
import { changeRequest, type Operation } from "../ewayChange.ts";
import type { Books } from "../books.ts";
import { indiaDate } from "../portal.ts";

const number = "351000000123";
const other = "351000000456";
const location = { from_place: "Pune", from_state: "27", vehicle_no: "MH12AB1234" };
const date = "23/10/2026 11:28:00 AM";
const cases: [Operation, Record<string, string>, Record<string, unknown>][] = [
  [
    "update-vehicle",
    { ...location, reason_code: "1", reason_remark: "Breakdown" },
    { vehicle_update_date: date, valid_upto: date },
  ],
  [
    "update-transporter",
    { transporter_id: seller },
    { transporter_id: seller, transporter_update_date: date },
  ],
  [
    "extend-validity",
    {
      ...location,
      from_pincode: "411001",
      remaining_distance: "25",
      extension_reason_code: "1",
      extension_remark: "Flood",
      consignment_status: "M",
    },
    { updated_date: date, valid_upto: date },
  ],
  [
    "consolidated",
    { ...location, other_bills: other },
    { consolidated_ewaybill_no: "6664724106", consolidated_ewaybill_date: date, ewaybill_count: 2 },
  ],
];
for (const [op, details, response] of cases)
  NodeTest.test("mock " + op, async () => {
    const body = changeRequest(op, number, details);
    const result = await changeEway(
      "dummy",
      op,
      body,
      new AbortController().signal,
      async (url, init) => {
        NodeAssert.equal(url, "https://www.gstinapi.in/v1/ewaybill/" + op);
        NodeAssert.deepEqual(JSON.parse(String(init?.body)), body);
        return Response.json({ success: true, ewaybill_no: number, ...response });
      },
    );
    NodeAssert.equal(result.date, "2026-10-23");
    await NodeAssert.rejects(
      changeEway("dummy", op, body, new AbortController().signal, async () =>
        Response.json({ success: true, ewaybill_no: other, ...response, ewaybill_count: 1 }),
      ),
    );
  });
NodeTest.test(
  "owner approval, receipt recovery, duplicate protection and uncertain outcomes",
  async (t) => {
    const access = new LocalAccess();
    t.after(() => access.close());
    const owner =
      "raven_session=" + (await access.authenticate("enable", undefined, "owner credentials"));
    const books = {
      company: i.company,
      invoices: [i],
      revision: 1,
      portalRecords: [number, other].map((n) => ({
        kind: "eway",
        invoiceId: i.id,
        number: n,
        date: indiaDate(),
        validThrough: indiaDate(),
      })),
    } as unknown as Books;
    const protection = {
      supported: true,
      protect: async (s: string) => Buffer.from(s),
      unprotect: async (b: Uint8Array) => Buffer.from(b).toString(),
    };
    access.setGstKey(
      i.company.id,
      Buffer.from(JSON.stringify({ company: i.company.id, key: "mock-key" })),
    );
    let calls = 0;
    const service = gstService(
      { read: () => books, revision: () => 1 },
      access,
      protection,
      undefined,
      undefined,
      {
        generateIrn: async () => {
          calls++;
          return {
            irn: "a".repeat(64),
            ackNo: "112010012345678",
            ackDate: date,
            signedQr: "qr",
            signedInvoice: "x".repeat(8000),
            existing: false,
          };
        },
        changeEway: async () => {
          calls++;
          throw new Error("private");
        },
      },
    );
    const data = {
      action: "generateIrn",
      invoiceId: i.id,
      gstin: seller,
      revision: 1,
      approved: true,
      sellerCity: "Pune",
      buyerCity: "Bengaluru",
      username: "mock",
      password: "dummy",
    };
    const run = (patch: Record<string, unknown>, cookie = owner) =>
      service(i.company.id, cookie, { ...data, ...patch }, new AbortController().signal);
    await NodeAssert.rejects(run({}, ""));
    await NodeAssert.rejects(run({ approved: false }));
    await NodeAssert.rejects(run({ revision: 2 }));
    NodeAssert.equal(calls, 0);
    const receipt = await run({});
    NodeAssert.deepEqual(await run({ action: "irnStatus" }), receipt);
    NodeAssert.deepEqual(await run({}), receipt);
    NodeAssert.equal(calls, 1);
    const change = {
      action: "changeEway",
      operation: "consolidated",
      number,
      details: { ...location, other_bills: other },
    };
    NodeAssert.deepEqual(await run({ ...change, action: "changeStatus" }), {
      enabled: true,
      pending: false,
    });
    await NodeAssert.rejects(run(change), /uncertain/);
    NodeAssert.deepEqual(await run(change), { enabled: true, pending: true });
    NodeAssert.equal(calls, 2);
  },
);
