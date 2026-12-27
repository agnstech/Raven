import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { cancelEway, generateFromIrn, lookup, verifyKey } from "./gst/gstinApi.ts";
import { Problem } from "./ledger.ts";
import { LocalAccess } from "./access.ts";
import { gstService } from "./gst/service.ts";
import { windowsProtection } from "./windowsProtection.ts";
import type { Books } from "../books.ts";

const signal = new AbortController().signal;
NodeTest.test("key checks use only the fixed provider sample", async () => {
  const sample = "00AAAAA0000A1ZT";
  await verifyKey("example", signal, async (url) => {
    NodeAssert.equal(url, "https://www.gstinapi.in/v1/gstin/" + sample);
    return Response.json({ success: true, gstin: sample, data: { gstin: sample }, test: true });
  });
  await NodeAssert.rejects(verifyKey("example", signal, reply({ success: true, gstin: "other" })));
});
const gstin = "33AAACC1206D1ZN";
const details = {
  gstin,
  username: "user",
  password: "secret",
  irn: "a".repeat(64),
  vehicle: "TN01AB1234",
  distance: 0,
};
const dispatchFrom = {
  name: "South warehouse",
  address1: "27 Station Road",
  address2: "Industrial Area",
  location: "Bengaluru",
  state: "29",
  pin: "560001",
};
const shipTo = {
  address1: "11 Market Street",
  location: "Delhi",
  state: "07",
  pin: "110001",
};
const data = { gstin, legal_name: "Example Ltd", trade_name: "Example", status: "Active" };
const bill = {
  already_existed: false,
  success: true,
  irn: details.irn,
  ewaybill_no: "123456789012",
  ewaybill_date: "2028-02-29 00:01:00",
  ewaybill_valid_upto: "01/03/2028 11:59:00 PM",
};
const reply =
  (value: unknown): typeof fetch =>
  async () =>
    Response.json(value);

NodeTest.test(
  "Windows protection recovers receipts with full-length multilingual shipment addresses",
  { skip: !windowsProtection.supported && "Requires Windows account protection" },
  async () => {
    const text = "क".repeat(100);
    const lines = { address1: text, address2: text, location: text };
    const payload = JSON.stringify({
      company: "c".repeat(36),
      invoiceId: "i".repeat(36),
      irn: details.irn,
      receipt: {
        number: "12345678901234",
        date: "2026-12-26",
        validThrough: "2026-12-27",
        existing: false,
        vehicle: "KA0123456789012",
        dispatchFrom: { ...dispatchFrom, ...lines, name: text },
        shipTo: { ...shipTo, ...lines },
      },
    });
    const wrapped = await windowsProtection.protect(payload);
    NodeAssert.equal(await windowsProtection.unprotect(wrapped), payload);
  },
);

NodeTest.test("lookup checks both identities and returns only registration fields", async () => {
  const result = await lookup("key", gstin, signal, async (url, init) => {
    NodeAssert.equal(url, "https://www.gstinapi.in/v1/gstin/" + gstin);
    NodeAssert.equal(init?.method, "GET");
    NodeAssert.equal(init?.redirect, "error");
    NodeAssert.equal(new Headers(init?.headers).get("x-api-key"), "key");
    return Response.json({ success: true, gstin, data });
  });
  NodeAssert.deepEqual(result, {
    gstin,
    legalName: "Example Ltd",
    tradeName: "Example",
    status: "Active",
  });
  for (const patch of [
    { gstin: "other" },
    { data: { ...data, gstin: "other" } },
    { success: false },
  ]) {
    await NodeAssert.rejects(
      lookup("key", gstin, signal, reply({ success: true, gstin, data, ...patch })),
      Problem,
    );
  }
});

NodeTest.test("transport fields use provider names and road-only vehicle details", async () => {
  for (const mode of ["1", "2", "3", "4"] as const) {
    await generateFromIrn(
      "key",
      {
        ...details,
        mode,
        vehicleType: "O",
        transporterId: gstin,
        transporterName: "Cargo",
        documentNo: "P1234567890",
        documentDate: "2028-02-29",
      },
      signal,
      async (_, init) => {
        const body = JSON.parse(String(init?.body));
        NodeAssert.equal(body.trans_mode, mode);
        NodeAssert.equal(body.vehicle_no, mode === "1" ? details.vehicle : undefined);
        NodeAssert.equal(body.vehicle_type, mode === "1" ? "O" : undefined);
        NodeAssert.equal(body.trans_id, gstin);
        NodeAssert.equal(body.trans_name, "Cargo");
        NodeAssert.equal(body.trans_doc_no, "P1234567890");
        NodeAssert.equal(body.trans_doc_date, "29/02/2028");
        return Response.json(bill);
      },
    );
  }
});

NodeTest.test(
  "IRN address additions use the NIC wire fields and preserve state codes",
  async () => {
    await generateFromIrn("key", { ...details, dispatchFrom, shipTo }, signal, async (_, init) => {
      const body = JSON.parse(String(init?.body));
      NodeAssert.deepEqual(body.disp_dtls, {
        Nm: dispatchFrom.name,
        Addr1: dispatchFrom.address1,
        Addr2: dispatchFrom.address2,
        Loc: dispatchFrom.location,
        Pin: 560001,
        Stcd: "29",
      });
      NodeAssert.deepEqual(body.exp_ship_dtls, {
        Addr1: shipTo.address1,
        Loc: shipTo.location,
        Pin: 110001,
        Stcd: "07",
      });
      return Response.json(bill);
    });
  },
);

NodeTest.test("road generation sends the e-invoice user and preserves Indian dates", async () => {
  const result = await generateFromIrn(
    "key",
    { ...details, shipToOnIrn: true },
    signal,
    async (url, init) => {
      NodeAssert.equal(url, "https://www.gstinapi.in/v1/ewaybill/from-irn");
      NodeAssert.equal(init?.method, "POST");
      NodeAssert.equal(init?.redirect, "error");
      NodeAssert.ok(init?.signal);
      NodeAssert.deepEqual(JSON.parse(String(init.body)), {
        gstin,
        einv_username: "user",
        password: "secret",
        irn: details.irn,
        distance: 0,
        vehicle_no: details.vehicle,
        trans_mode: "1",
        vehicle_type: "R",
        test_mode: false,
      });
      return Response.json({ ...bill, already_existed: true });
    },
  );
  NodeAssert.deepEqual(result, {
    number: bill.ewaybill_no,
    date: "2028-02-29",
    validThrough: "2028-03-01",
    existing: true,
  });
  NodeAssert.equal((await generateFromIrn("key", details, signal, reply(bill))).existing, false);
});

NodeTest.test("rejects synthetic, mismatched and malformed bills", async () => {
  for (const patch of [
    { test_mode: true },
    { billed_to: "test_mode" },
    { irn: "b".repeat(64) },
    { gstin: "other" },
    { ewaybill_no: "TEST-123456789012" },
    { already_existed: "false" },
    { already_existed: undefined },
    { ewaybill_date: "29/02/2027" },
    { ewaybill_date: "2028-02-29 24:00:00" },
    { ewaybill_valid_upto: "01/03/2028 13:00:00 PM" },
    { ewaybill_valid_upto: "2028-02-28" },
  ]) {
    await NodeAssert.rejects(
      generateFromIrn("key", details, signal, reply({ ...bill, ...patch })),
      Problem,
    );
  }
});

const cancellation = {
  gstin,
  username: "eway-user",
  password: "secret",
  number: bill.ewaybill_no,
  reasonCode: "2",
  remark: "Duplicate entry",
};
const cancelled = {
  success: true,
  ewaybill_no: cancellation.number,
  cancel_date: "29/02/2028 11:59:00 PM",
};

NodeTest.test("cancellation sends the e-way user and returns only receipt fields", async () => {
  const result = await cancelEway("key", cancellation, signal, async (url, init) => {
    NodeAssert.equal(url, "https://www.gstinapi.in/v1/ewaybill/cancel");
    NodeAssert.equal(init?.method, "POST");
    NodeAssert.equal(init?.redirect, "error");
    NodeAssert.equal(new Headers(init?.headers).get("x-api-key"), "key");
    NodeAssert.deepEqual(JSON.parse(String(init?.body)), {
      gstin,
      gstin_username: "eway-user",
      password: "secret",
      ewaybill_no: bill.ewaybill_no,
      cancel_reason_code: "2",
      cancel_remark: "Duplicate entry",
      test_mode: false,
    });
    return Response.json(cancelled);
  });
  NodeAssert.deepEqual(result, {
    number: bill.ewaybill_no,
    date: "2028-02-29",
    reasonCode: "2",
    remark: "Duplicate entry",
  });
});

NodeTest.test("rejects synthetic, mismatched and malformed cancellations", async () => {
  for (const patch of [
    { success: false },
    { test: true },
    { test_mode: true },
    { billed_to: "test_mode" },
    { gstin: "other" },
    { ewaybill_no: "123456789013" },
    { ewaybill_no: 123456789012 },
    { ewaybill_no: undefined },
    { cancel_date: undefined },
    { cancel_date: "29/02/2027" },
    { cancel_date: "2028-02-29 24:00:00" },
  ]) {
    await NodeAssert.rejects(
      cancelEway("key", cancellation, signal, reply({ ...cancelled, ...patch })),
      { status: 502 },
    );
  }
});

NodeTest.test("failures are bounded, sanitized and never retried", async () => {
  let calls = 0;
  for (const response of [
    null,
    new Response("secret", { status: 400 }),
    new Response("secret"),
    Response.json({ ...bill, padding: "x".repeat(140000) }),
  ]) {
    await NodeAssert.rejects(
      generateFromIrn("key", details, signal, async () => {
        calls++;
        if (!response) throw new Error("secret");
        return response;
      }),
      (error) => error instanceof Problem && !error.message.includes("secret"),
    );
  }
  await NodeAssert.rejects(
    generateFromIrn("key", details, AbortSignal.abort(), async () => {
      calls++;
      return Response.json(bill);
    }),
    Problem,
  );
  NodeAssert.equal(calls, 4);
});

NodeTest.test(
  "company-bound keys and IRN receipts survive retries without duplicate submissions",
  async (t) => {
    const epoch = Date.UTC(2026, 11, 15, 19, 30);
    t.mock.timers.enable({ apis: ["Date"], now: epoch });
    const access = new LocalAccess();
    t.after(() => access.close());
    const owner =
      "raven_session=" + (await access.authenticate("enable", undefined, "owner credentials"));
    const company = { id: "company", taxId: "29ACGPI2251K1ZJ" };
    const invoiceId = "sale";
    const indiaDay = (ago: number) =>
      new Date(epoch + 330 * 60_000 - ago * 86_400_000).toISOString().slice(0, 10);
    const invoice = {
      id: invoiceId,
      status: "issued",
      kind: "sale",
      company,
      date: indiaDay(181),
      party: { address: "1 Client Road" },
      shipTo: "11 Market Street, Delhi 110001",
    };
    const books = {
      company,
      revision: 3,
      invoices: [invoice],
      portalRecords: [{ invoiceId, kind: "irn", number: details.irn }],
    } as unknown as Books;
    const ledger = { revision: () => books.revision, read: () => books };
    const protection = {
      supported: true,
      protect: async (value: string) => Buffer.from(value),
      unprotect: async (value: Uint8Array) => Buffer.from(value).toString(),
    };
    const secret = "provider-test-key";
    const tab = new AbortController();
    let submissions = 0;
    let billDate = indiaDay(0);
    let billNumber = "123456789012";
    const api = {
      verifyKey: async (key: string) => {
        if (key !== secret) throw new Error("private");
      },
      lookup,
      generateFromIrn: async (
        key: string,
        info: Parameters<typeof generateFromIrn>[1],
        providerSignal: AbortSignal,
      ) => {
        submissions++;
        NodeAssert.equal(key, secret);
        NodeAssert.equal(info.gstin, company.taxId);
        if (submissions === 1) throw new Error("private");
        if (submissions === 2) {
          tab.abort();
          providerSignal.throwIfAborted();
        }
        return {
          number: billNumber,
          date: billDate,
          validThrough: indiaDay(-1),
          existing: billNumber === "123456789012",
        };
      },
    };
    const run = (input: unknown, caller = signal) =>
      gstService(ledger, access, protection, api)(company.id, owner, input, caller);
    const connect = { action: "connect", approved: true, key: secret };
    await NodeAssert.rejects(run({ ...connect, approved: false }), { status: 403 });
    const saved = await run(connect);
    NodeAssert.equal(JSON.stringify(saved).includes(secret), false);
    NodeAssert.equal(access.gstKey("other"), undefined);
    await NodeAssert.rejects(run({ ...connect, key: "bad-test-key" }), { status: 502 });
    const generate = {
      ...details,
      action: "generate",
      invoiceId,
      revision: 3,
      approved: true,
      shipToOnIrn: true,
    };
    const status = { action: "ewayStatus", invoiceId, irn: details.irn };
    await NodeAssert.rejects(run({ ...status, irn: "b".repeat(64) }), /reference changed/);
    await NodeAssert.rejects(run(generate), /180 days/);
    invoice.date = indiaDay(180);
    NodeAssert.deepEqual(await run(status), { enabled: true, pending: false });
    for (const update of [
      { shipToOnIrn: undefined },
      { shipToOnIrn: "true" },
      { shipTo },
      { shipToOnIrn: undefined, shipTo: { ...shipTo, pin: "123" } },
      { dispatchFrom: { ...dispatchFrom, name: "" } },
      {
        shipToOnIrn: undefined,
        dispatchFrom,
        shipTo: { ...shipTo, pin: dispatchFrom.pin, state: dispatchFrom.state },
      },
      { approved: false },
      { revision: 2 },
      { irn: "x" },
      { distance: -1 },
      { vehicle: "" },
      { mode: "5" },
      { vehicleType: "X" },
      { transporterId: "invalid" },
      { transporterName: 'The "Quick" Transport Co.' },
      { transporterName: "TC" },
      { mode: "2", vehicle: undefined },
      { mode: "3", documentNo: "123", documentDate: indiaDay(0) },
      { documentNo: "123" },
      { documentDate: indiaDay(0) },
      { documentNo: "123", documentDate: indiaDay(-1) },
      { documentNo: "123", documentDate: indiaDay(181) },
    ])
      await NodeAssert.rejects(run({ ...generate, ...update }), Problem);
    await NodeAssert.rejects(run(generate, AbortSignal.abort()), { name: "AbortError" });
    NodeAssert.equal(access.dispatch(details.irn), undefined);
    NodeAssert.equal(submissions, 0);
    await NodeAssert.rejects(run(generate), { status: 502 });
    NodeAssert.deepEqual(await run(status), { enabled: true, pending: true });
    await NodeAssert.rejects(run(generate), { status: 409 });
    const retry = { ...generate, checkedPortal: true };
    const existing = await run(
      {
        ...retry,
        vehicle: undefined,
        mode: "4",
        dispatchFrom,
        documentNo: "BL-1",
        documentDate: indiaDay(0),
      },
      tab.signal,
    );
    NodeAssert.equal(tab.signal.aborted, true);
    NodeAssert.deepEqual(await run(status), existing);
    NodeAssert.deepEqual(existing, {
      enabled: true,
      pending: false,
      receipt: { number: billNumber, date: billDate, validThrough: indiaDay(-1), existing: true },
    });
    const cached = access.dispatch(details.irn);
    NodeAssert.ok(cached);
    const stale = {
      company: company.id,
      invoiceId,
      irn: details.irn,
      receipt: {
        number: billNumber,
        date: indiaDay(-1),
        validThrough: indiaDay(-1),
        existing: true,
      },
    };
    access.recordDispatch(details.irn, await protection.protect(JSON.stringify(stale)));
    NodeAssert.deepEqual(await run(status), { enabled: true, pending: true });
    access.recordDispatch(details.irn, cached);
    await NodeAssert.rejects(run(retry), { status: 409 });
    NodeAssert.equal(submissions, 2);
    const retired = {
      kind: "eway",
      id: "retired",
      invoiceId,
      number: billNumber,
      date: billDate,
      inactive: "mistake",
      reason: "Returned",
    } as const;
    books.portalRecords?.push(retired);
    NodeAssert.deepEqual(await run(status), existing);
    await NodeAssert.rejects(run(retry), { status: 409 });
    NodeAssert.equal(submissions, 2);
    books.portalRecords?.pop();
    books.portalRecords?.push({
      kind: "eway",
      id: "other",
      number: billNumber,
      invoiceId: "other",
      date: billDate,
    });
    await NodeAssert.rejects(run(status), /another invoice/);
    await NodeAssert.rejects(run(retry), /another invoice/);
    books.portalRecords?.pop();
    NodeAssert.deepEqual(await run(status), existing);
    books.portalRecords?.push({ ...retired, inactive: "cancelled" });
    NodeAssert.deepEqual(await run(status), { enabled: true, pending: true });
    await NodeAssert.rejects(run(generate), { status: 409 });
    await NodeAssert.rejects(run(retry), /cancellation status/);
    billNumber = "123456789013";
    for (const invalidDate of [indiaDay(181), indiaDay(-1)]) {
      billDate = invalidDate;
      await NodeAssert.rejects(run(retry), /bill date/);
      NodeAssert.deepEqual(await run(status), { enabled: true, pending: true });
      NodeAssert.deepEqual(access.dispatch(details.irn), cached);
      await NodeAssert.rejects(run(generate), { status: 409 });
    }
    billDate = indiaDay(0);
    const next = await run({ ...retry, shipToOnIrn: undefined, dispatchFrom, shipTo });
    NodeAssert.deepEqual(next, {
      enabled: true,
      pending: false,
      receipt: {
        number: billNumber,
        date: billDate,
        validThrough: indiaDay(-1),
        existing: false,
        vehicle: details.vehicle,
        transport: { mode: "1", distance: 0, vehicle: details.vehicle, vehicleType: "R" },
        dispatchFrom,
        shipTo,
      },
    });
    NodeAssert.deepEqual(await run(status), next);
    // A saved cancellation must survive an older register snapshot.
    access.recordDispatch("cancel:" + billNumber, Buffer.from("confirmed"));
    NodeAssert.deepEqual(await run(status), { enabled: true, pending: true });
    await NodeAssert.rejects(run(generate), { status: 409 });
    await run({ action: "disconnect", approved: true });
    NodeAssert.equal(access.gstKey(company.id), undefined);
    await NodeAssert.rejects(run(retry), { status: 403 });
    NodeAssert.equal(submissions, 6);
  },
);

NodeTest.test("only owners can cancel once and resume a confirmed receipt", async (t) => {
  const epoch = Date.UTC(2026, 11, 15, 19, 30);
  t.mock.timers.enable({ apis: ["Date"], now: epoch });
  const access = new LocalAccess();
  t.after(() => access.close());
  const owner =
    "raven_session=" + (await access.authenticate("enable", undefined, "owner credentials"));
  const company = { id: "company", taxId: "29ACGPI2251K1ZJ" };
  await access.manageMember(owner, {
    action: "create",
    username: "Staff_1",
    password: "staff passphrase",
    companyId: company.id,
    role: "viewer",
  });
  const staff =
    "raven_session=" +
    (await access.authenticate("unlock", "staff passphrase", undefined, undefined, "Staff_1"));
  const invoiceId = "sale";
  const { number, reasonCode, remark } = cancellation;
  const date = "2026-12-16";
  const record = { invoiceId, kind: "eway", number, date };
  const books = {
    company,
    revision: 3,
    invoices: [{ id: invoiceId, kind: "sale", status: "issued", company }],
    portalRecords: [record],
  } as unknown as Books;
  const ledger = { revision: () => books.revision, read: () => books };
  const protection = {
    supported: true,
    protect: async (value: string) => Buffer.from(value),
    unprotect: async (value: Uint8Array) => Buffer.from(value).toString(),
  };
  const key = "provider-test-key";
  access.setGstKey(company.id, Buffer.from(JSON.stringify({ company: company.id, key })));
  const receipt = { number, date, reasonCode, remark };
  const tab = new AbortController();
  const calls: unknown[] = [];
  const service = () =>
    gstService(ledger, access, protection, undefined, async (token, info, providerSignal) => {
      calls.push({ token, info });
      if (calls.length === 1) throw new Error("private");
      tab.abort();
      providerSignal.throwIfAborted();
      return receipt;
    });
  const handle = service();
  const run = (input: unknown) => handle(company.id, owner, input, signal);
  const status = { action: "cancelStatus", invoiceId, number };
  const cancel = {
    ...cancellation,
    remark: "  Duplicate entry  ",
    action: "cancelEway",
    invoiceId,
    approved: true,
    revision: 3,
  };
  await NodeAssert.rejects(handle(company.id, staff, cancel, signal), { status: 403 });
  await NodeAssert.rejects(run({ ...cancel, approved: false }), { status: 403 });
  await NodeAssert.rejects(run({ ...cancel, revision: 2 }), { status: 409 });
  await NodeAssert.rejects(run({ ...cancel, revision: undefined }), { status: 409 });
  await NodeAssert.rejects(run({ ...cancel, number: "123456789013" }), { status: 409 });
  for (const update of [{ username: "" }, { password: "" }, { reasonCode: "5" }, { remark: "ab" }])
    await NodeAssert.rejects(run({ ...cancel, ...update }), Problem);
  record.date = "2000-01-01";
  NodeAssert.deepEqual(await run(status), { enabled: false, pending: false });
  await NodeAssert.rejects(run(cancel), { status: 403 });
  record.date = date;
  NodeAssert.deepEqual(await run(status), { enabled: true, pending: false });
  NodeAssert.equal(calls.length, 0);
  await NodeAssert.rejects(run(cancel), { status: 502 });
  NodeAssert.deepEqual(await run(status), { enabled: true, pending: true });
  await NodeAssert.rejects(run(cancel), { status: 409 });
  NodeAssert.equal(calls.length, 1);

  const retry = { ...cancel, checkedPortal: true };
  const confirmed = { enabled: false, pending: false, receipt };
  const first = handle(company.id, owner, retry, tab.signal);
  await NodeAssert.rejects(run(retry), { status: 409 });
  NodeAssert.deepEqual(await first, confirmed);
  NodeAssert.equal(tab.signal.aborted, true);
  const resume = service();
  NodeAssert.deepEqual(await resume(company.id, owner, status, signal), confirmed);
  await NodeAssert.rejects(resume(company.id, owner, retry, signal), { status: 409 });
  const expected = { token: key, info: { ...cancellation, gstin: company.taxId } };
  NodeAssert.deepEqual(calls, [expected, expected]);
});
