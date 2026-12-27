import type { ShipmentAddress, ShipmentAddresses } from "../../ewayAddress.ts";
import { Problem } from "../ledger.ts";

type Fields = Record<string, unknown>;

function invalid(): never {
  throw new Problem("Invalid response from GSTIN API.", 502);
}

function fields(value: unknown): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Fields;
}

function required(value: unknown) {
  if (typeof value !== "string" || !value.trim()) invalid();
  return value.trim();
}

async function call(
  key: string,
  path: string,
  caller: AbortSignal,
  request: typeof fetch,
  body?: Fields,
) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(30_000)]);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    signal.throwIfAborted();
    const response = await request("https://www.gstinapi.in/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: { "x-api-key": key, ...(body && { "content-type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal,
    });
    reader = response.body?.getReader();
    if (response.status !== 200 || response.redirected || !reader) throw new Error();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let json = "";
    let bytes = 0;
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 128 * 1024) throw new Error();
      json += decoder.decode(chunk.value, { stream: true });
    }
    const result = fields(JSON.parse(json + decoder.decode()));
    if (
      result.success !== true ||
      (result.test_mode !== undefined && result.test_mode !== false) ||
      result.billed_to === "test_mode"
    )
      invalid();
    return result;
  } catch {
    void reader?.cancel().catch(() => {});
    if (signal.aborted) throw new Problem("GSTIN API request interrupted.", 504);
    throw new Problem("GSTIN API request failed.", 502);
  }
}

export async function verifyKey(key: string, signal: AbortSignal, request = fetch) {
  const sample = "00AAAAA0000A1ZT";
  const result = await call(key, "gstin/" + sample, signal, request);
  if (result.gstin !== sample || fields(result.data).gstin !== sample) invalid();
}

export async function lookup(key: string, gstin: string, signal: AbortSignal, request = fetch) {
  if (gstin === "00AAAAA0000A1ZT") throw new Problem("Sample GSTIN is not supported.");
  const result = await call(key, "gstin/" + encodeURIComponent(gstin), signal, request);
  const data = fields(result.data);
  if (result.test === true || result.gstin !== gstin || data.gstin !== gstin) invalid();
  const trade = data.trade_name ?? "";
  if (typeof trade !== "string") invalid();
  const legalName = required(data.legal_name),
    status = required(data.status);
  if (
    status.length > 80 ||
    [legalName, trade, status].some((v) => v.length > 512 || /\p{Cc}/u.test(v) || v.includes(key))
  )
    invalid();
  return { gstin, legalName, tradeName: trade.trim(), status };
}

// The provider's timestamps are local Indian wall times. Keep their calendar day.
function indiaDate(value: unknown) {
  const match =
    /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{2})\/(\d{2})\/(\d{4}))(?: (\d{2}):[0-5]\d:[0-5]\d( AM| PM)?)?$/.exec(
      required(value),
    );
  if (!match) invalid();
  const [, year, month, day, d, m, y, hour, period] = match;
  if (hour && (period ? +hour < 1 || +hour > 12 : +hour > 23)) invalid();
  const iso = [year ?? y, month ?? m, day ?? d].join("-");
  const date = new Date(iso);
  if (
    iso.startsWith("0000") ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== iso
  )
    invalid();
  return iso;
}

function addressFields(address: ShipmentAddress) {
  return {
    Addr1: address.address1,
    ...(address.address2 && { Addr2: address.address2 }),
    Loc: address.location,
    Pin: Number(address.pin),
    Stcd: address.state,
  };
}

type Details = ShipmentAddresses & {
  gstin: string;
  username: string;
  password: string;
  irn: string;
  mode?: "1" | "2" | "3" | "4";
  vehicle?: string;
  vehicleType?: "R" | "O";
  transporterId?: string;
  transporterName?: string;
  documentNo?: string;
  documentDate?: string;
  distance: number;
};

export async function generateFromIrn(
  key: string,
  details: Details,
  signal: AbortSignal,
  request = fetch,
) {
  const { gstin, username, password, irn, vehicle, distance } = details;
  const result = await call(key, "ewaybill/from-irn", signal, request, {
    gstin,
    einv_username: username,
    password,
    irn,
    distance,
    trans_mode: details.mode ?? "1",
    ...((details.mode ?? "1") === "1" && {
      vehicle_no: vehicle,
      vehicle_type: details.vehicleType ?? "R",
    }),
    trans_id: details.transporterId,
    trans_name: details.transporterName,
    trans_doc_no: details.documentNo,
    trans_doc_date: details.documentDate?.split("-").reverse().join("/"),
    disp_dtls: details.dispatchFrom && {
      Nm: details.dispatchFrom.name,
      ...addressFields(details.dispatchFrom),
    },
    exp_ship_dtls: details.shipTo && addressFields(details.shipTo),
    test_mode: false,
  });
  if (
    typeof result.irn !== "string" ||
    result.irn.toLowerCase() !== irn.toLowerCase() ||
    (result.gstin !== undefined && result.gstin !== gstin)
  )
    invalid();
  const number = required(result.ewaybill_no);
  const date = indiaDate(result.ewaybill_date);
  const validThrough = indiaDate(result.ewaybill_valid_upto);
  const existing = result.already_existed;
  if (
    result.test === true ||
    !/^\d{12}(?:\d{2})?$/.test(number) ||
    validThrough < date ||
    typeof existing !== "boolean"
  )
    invalid();
  return { number, date, validThrough, existing };
}

export async function cancelEway(
  key: string,
  details: {
    gstin: string;
    username: string;
    password: string;
    number: string;
    reasonCode: string;
    remark: string;
  },
  signal: AbortSignal,
  request = fetch,
) {
  const { gstin, username, password, number, reasonCode, remark } = details;
  const result = await call(key, "ewaybill/cancel", signal, request, {
    gstin,
    gstin_username: username,
    password,
    ewaybill_no: number,
    cancel_reason_code: reasonCode,
    cancel_remark: remark,
    test_mode: false,
  });
  if (
    result.test === true ||
    result.ewaybill_no !== number ||
    (result.gstin !== undefined && result.gstin !== gstin)
  )
    invalid();
  return { number, date: indiaDate(result.cancel_date), reasonCode, remark };
}

// Server only. Persist and reconcile the response before allowing further submissions.
// Signed strings are opaque provider evidence, not locally verified signatures.
export async function generateIrn(
  key: string,
  details: ReturnType<typeof import("../../irnRequest.ts").prepareIrn> & {
    username: string;
    password: string;
  },
  signal: AbortSignal,
  request = fetch,
) {
  const { gstin, username, password, payload } = details;
  if (!key.trim() || !username.trim() || !password || gstin !== payload.SellerDtls.Gstin) invalid();
  const result = await call(key, "einvoice", signal, request, {
    gstin,
    einv_username: username,
    password,
    payload,
  });
  const irn = required(result.irn);
  const ackNo = required(result.ack_no);
  const ackDate = required(result.ack_date);
  indiaDate(ackDate);
  if (
    result.test === true ||
    required(result.doc_no).toUpperCase() !== payload.DocDtls.No.toUpperCase() ||
    !/^[a-f0-9]{64}$/i.test(irn) ||
    !/^\d{15}$/.test(ackNo) ||
    typeof result.already_existed !== "boolean"
  )
    invalid();
  return {
    irn,
    ackNo,
    ackDate,
    signedQr: required(result.qr_code_image),
    signedInvoice: required(result.signed_invoice),
    existing: result.already_existed,
  };
}

export async function changeEway(
  key: string,
  op: import("../../ewayChange.ts").Operation,
  body: Fields,
  signal: AbortSignal,
  request = fetch,
) {
  const r = await call(key, "ewaybill/" + op, signal, request, body);
  if (r.test === true) invalid();
  if (op === "consolidated") {
    const number = required(r.consolidated_ewaybill_no);
    if (
      !/^\d{10,12}$/.test(number) ||
      !Array.isArray(body.ewaybill_nos) ||
      r.ewaybill_count !== body.ewaybill_nos.length
    )
      invalid();
    return { number, date: indiaDate(r.consolidated_ewaybill_date), count: r.ewaybill_count };
  }
  if (r.ewaybill_no !== body.ewaybill_no) invalid();
  const number = required(r.ewaybill_no);
  if (op === "update-transporter") {
    if (r.transporter_id !== body.transporter_id) invalid();
    return {
      number,
      date: indiaDate(r.transporter_update_date),
      transporter: required(r.transporter_id),
    };
  }
  return {
    number,
    date: indiaDate(op === "update-vehicle" ? r.vehicle_update_date : r.updated_date),
    validThrough: indiaDate(r.valid_upto),
  };
}
