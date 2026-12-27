import { seal, unseal } from "./receipt.ts";
import { generateIrn, changeEway } from "./gstinApi.ts";
import { prepareIrn } from "../../irnRequest.ts";
import { operations, changeRequest, type Operation } from "../../ewayChange.ts";
import { inspectGstin } from "../../gstin.ts";
import { indiaDate } from "../../portal.ts";
import type { LocalAccess } from "../access.ts";
import { gstConfigured, lookupGstin } from "../gstLookup.ts";
import { Problem, shipmentAddresses, shipmentTransport } from "../ledger.ts";
import type { Workspace } from "../workspace.ts";
import { windowsProtection } from "../windowsProtection.ts";
import { verifyKey, lookup, generateFromIrn, cancelEway } from "./gstinApi.ts";

function fields(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Problem("Invalid GST request.");
  return value as Record<string, unknown>;
}

function sameKey(before: Uint8Array | undefined, after: Uint8Array | undefined) {
  if (
    before
      ? !after || before.length !== after.length || before.some((byte, i) => byte !== after[i])
      : after
  )
    throw new Problem("The GST connection changed. Reopen this screen.", 409);
}

export function gstService(
  ledger: Pick<Workspace, "read" | "revision">,
  access: LocalAccess,
  protection = windowsProtection,
  api = { verifyKey, lookup, generateFromIrn },
  cancel = cancelEway,
  live = { generateIrn, changeEway },
) {
  const submitting = new Set<string>();
  function status(company: string) {
    const saved = !!access.gstKey(company);
    return {
      provider: saved ? "gstinapi" : gstConfigured() ? "sandbox" : "none",
      supported: protection.supported,
      sandbox: gstConfigured(),
    };
  }
  return async (
    company: string,
    cookie: string | undefined,
    input: unknown,
    signal: AbortSignal,
  ) => {
    const owner = () => access.requireOwner(cookie);
    owner();
    if (!company || ledger.revision(company) === undefined) throw new Problem("Choose a company.");
    const data = fields(input);
    const { action, approved } = data;
    const wrapped = access.gstKey(company);
    function recheck() {
      owner();
      sameKey(wrapped, access.gstKey(company));
      signal.throwIfAborted();
    }
    function beginDispatch(identity: string) {
      signal.throwIfAborted();
      // A reload cannot undo a live request. Keep listening for the receipt
      // within the provider deadline even if the original tab disconnects.
      // A previous receipt already blocks automatic retries. Keep it until
      // a replacement has been confirmed and durably encrypted.
      if (access.dispatch(identity) === undefined) access.recordDispatch(identity, null);
      return AbortSignal.timeout(30_000);
    }
    async function key() {
      if (!wrapped) throw new Problem("Connect GSTINAPI.in in Settings.", 409);
      const decoded = fields(
        JSON.parse(
          await protection.unprotect(wrapped).catch(() => {
            throw new Problem("Windows could not unlock the API key. Reconnect this company.", 503);
          }),
        ),
      );
      recheck();
      if (decoded.company !== company || typeof decoded.key !== "string")
        throw new Problem("Reconnect this company.", 409);
      return decoded.key;
    }
    if (action === "status") return status(company);
    if (action === "disconnect") {
      if (approved !== true) throw new Problem("Confirm removal first.", 403);
      access.setGstKey(company);
      return status(company);
    }
    if (action === "connect") {
      if (approved !== true) throw new Problem("Approve the key check first.", 403);
      if (!protection.supported)
        throw new Problem("Saving an API key requires Windows data protection.", 503);
      const candidate = typeof data.key === "string" ? data.key.trim() : "";
      if (!/^[!-~]{8,400}$/.test(candidate)) throw new Problem("Check your GSTINAPI.in key.");
      await api.verifyKey(candidate, signal).catch(() => {
        throw new Problem(
          "Could not verify the key. Check your key and connection. No settings changed.",
          502,
        );
      });
      const encrypted = await protection.protect(JSON.stringify({ company, key: candidate }));
      recheck();
      access.setGstKey(company, encrypted);
      return status(company);
    }
    if (action === "lookup") {
      if (approved !== true) throw new Problem("Approve this GSTIN lookup first.", 403);
      const gstin = typeof data.gstin === "string" ? data.gstin.trim().toUpperCase() : "";
      if (inspectGstin(gstin).kind !== "standard")
        throw new Problem("Enter a valid standard GSTIN.");
      const provider = status(company).provider;
      if (provider === "none" || provider !== data.provider)
        throw new Problem("Check the GST provider in Settings.", 409);
      const result =
        provider === "sandbox"
          ? await lookupGstin({ gstin, approved }, signal)
          : await api.lookup(await key(), gstin, signal);
      recheck();
      return result;
    }
    const cancelling = action === "cancelStatus" || action === "cancelEway";

    const books = ledger.read(company);
    const invoice = books.invoices.find((i) => i.id === data.invoiceId);
    const records = (books.portalRecords ?? []).filter(
      (r) => r.invoiceId === data.invoiceId && !r.inactive,
    );
    if (
      action === "irnStatus" ||
      action === "generateIrn" ||
      action === "changeEway" ||
      action === "changeStatus"
    ) {
      if (
        !books.company ||
        !invoice ||
        invoice.status !== "issued" ||
        invoice.kind !== "sale" ||
        invoice.company.taxId !== books.company.taxId ||
        inspectGstin(books.company.taxId).kind !== "standard"
      )
        throw new Problem("Check the issued sale and seller GSTIN.");
      const gstin = books.company.taxId;
      const changing = action === "changeEway" || action === "changeStatus";
      const op = data.operation as Operation;
      const number = String(data.number ?? "");
      const today = indiaDate();
      let change: Record<string, unknown> = {};
      if (changing) {
        if (
          typeof op !== "string" ||
          !Object.hasOwn(operations, op) ||
          !records.some((r) => r.kind === "eway" && r.number === number)
        )
          throw new Problem("Choose a recorded bill.");
        try {
          change = changeRequest(op, number, fields(data.details));
        } catch {
          throw new Problem("Check the e-way bill fields.");
        }
        const numbers = Array.isArray(change.ewaybill_nos) ? change.ewaybill_nos : [number];
        for (const n of numbers) {
          const record = books.portalRecords?.find(
            (r) => r.kind === "eway" && !r.inactive && r.number === n,
          );
          if (
            !record ||
            !record.validThrough ||
            record.date > today ||
            !books.invoices.some(
              (i) =>
                i.id === record.invoiceId &&
                i.kind === "sale" &&
                i.status === "issued" &&
                i.company.taxId === gstin,
            )
          )
            throw new Problem("Check bill ownership and validity.");
          const days = (Date.parse(today) - Date.parse(record.validThrough)) / 86400000;
          if (op === "extend-validity" ? days < 0 || days > 1 : days > 0)
            throw new Problem("Check the validity window on the portal.");
        }
      }
      const fy = Number(invoice.date.slice(0, 4)) - (invoice.date.slice(5, 7) < "04" ? 1 : 0);
      const id = JSON.stringify(
        changing ? [gstin, op, change] : [gstin, "INV", fy, invoice.number.toUpperCase()],
      );
      const binding = JSON.stringify([company, changing ? "" : invoice.id, id]);
      const old = access.dispatch(id);
      const enabled = !!wrapped && protection.supported;
      if (old) {
        const receipt = await unseal(protection, binding, old).catch(() => {
          throw new Problem("Receipt unavailable. Check the portal.", 409);
        });
        recheck();
        return { enabled, pending: false, receipt };
      }
      if (old === null || action === "irnStatus" || action === "changeStatus")
        return { enabled, pending: old === null };
      if (!enabled || approved !== true || data.gstin !== gstin || data.revision !== books.revision)
        throw new Problem("Refresh and approve the reviewed request.", 409);
      const { username, password } = data;
      if (
        typeof username !== "string" ||
        typeof password !== "string" ||
        !/^[!-~]{1,128}$/.test(username) ||
        !/^[!-~]{1,256}$/.test(password)
      )
        throw new Problem("Check API credentials.");
      if (
        !changing &&
        (invoice.date > today ||
          books.portalRecords?.some((r) => r.invoiceId === invoice.id && r.kind === "irn"))
      )
        throw new Problem("Check invoice date and IRN history.");
      const prepared = changing
        ? undefined
        : (() => {
            try {
              return prepareIrn(
                invoice,
                gstin,
                String(data.sellerCity ?? ""),
                String(data.buyerCity ?? ""),
              );
            } catch {
              throw new Problem("Check the invoice and localities.");
            }
          })();
      const token = await key();
      if (ledger.revision(company) !== books.revision || access.dispatch(id) !== undefined)
        throw new Problem("Refresh and check the portal.", 409);
      const deadline = beginDispatch(id);
      try {
        const receipt = prepared
          ? await live.generateIrn(token, { ...prepared, username, password }, deadline)
          : await live.changeEway(
              token,
              op,
              { ...change, gstin, gstin_username: username, password },
              deadline,
            );
        access.recordDispatch(id, await seal(protection, binding, receipt));
        owner();
        return { enabled, pending: false, receipt };
      } catch {
        throw new Problem("Result uncertain. Check the portal before taking further action.", 502);
      }
    }
    if (!cancelling && action !== "ewayStatus" && action !== "generate")
      throw new Problem("Unknown GST action.");
    if (cancelling) {
      const record = records.find((r) => r.kind === "eway" && r.number === data.number);
      if (!invoice || invoice.kind !== "sale" || invoice.status !== "issued" || !record)
        throw new Problem("Choose an active e-way bill on an issued sale.", 409);
      const { number } = record;
      const gstin = invoice.company.taxId;
      const identity = "cancel:" + number;
      const previous = access.dispatch(identity);
      // A register entry contains a day, not the generation time. NIC enforces the exact 24-hour deadline.
      const today = indiaDate();
      const eligible =
        record.date <= today && Date.parse(today) - Date.parse(record.date) <= 86_400_000;
      const enabled =
        !!wrapped &&
        protection.supported &&
        eligible &&
        /^\d{12}$/.test(number) &&
        gstin === books.company?.taxId &&
        inspectGstin(gstin).kind === "standard";
      const pending = previous === null;
      if (previous) {
        const saved = fields(JSON.parse(await protection.unprotect(previous)));
        recheck();
        if (
          saved.company !== company ||
          saved.invoiceId !== invoice.id ||
          fields(saved.receipt).number !== number
        )
          throw new Problem("A cancellation already exists. Check the portal.", 409);
        if (action === "cancelStatus")
          return { enabled: false, pending: false, receipt: saved.receipt };
        throw new Problem("Cancellation already confirmed. Save the receipt.", 409);
      }
      if (action === "cancelStatus") return { enabled, pending };
      if (!enabled || approved !== true)
        throw new Problem("Check eligibility and approve live cancellation.", 403);
      const { username, password, reasonCode } = data;
      const remark = typeof data.remark === "string" ? data.remark.trim() : "";
      if (
        typeof username !== "string" ||
        !/^[!-~]{1,128}$/.test(username) ||
        typeof password !== "string" ||
        !/^[!-~]{1,256}$/.test(password) ||
        typeof reasonCode !== "string" ||
        !/^[1-4]$/.test(reasonCode) ||
        remark.length < 3 ||
        remark.length > 50 ||
        /\p{Cc}/u.test(remark)
      )
        throw new Problem("Check the e-way API login, reason and remark.");
      if (submitting.has(identity) || (pending && data.checkedPortal !== true))
        throw new Problem("Check the existing request on the portal first.", 409);
      if (data.revision !== books.revision)
        throw new Problem("Review the latest invoice before cancelling.", 409);
      submitting.add(identity);
      try {
        const token = await key();
        if (ledger.revision(company) !== books.revision || access.dispatch(identity) !== previous)
          throw new Problem("Refresh and review this e-way bill.", 409);
        const receipt = await cancel(
          token,
          { gstin, username, password, number, reasonCode, remark },
          beginDispatch(identity),
        ).catch(() => {
          throw new Problem(
            "Cancellation unconfirmed. Check the official portal before retrying.",
            502,
          );
        });
        if (receipt.date < record.date || receipt.date > indiaDate())
          throw new Problem("Unexpected cancellation date. Check the official portal.", 502);
        const encrypted = await protection
          .protect(JSON.stringify({ company, invoiceId: invoice.id, receipt }))
          .catch(() => {
            throw new Problem(
              "Cancellation confirmed but the receipt could not be saved. Check the portal and mark it cancelled locally.",
              503,
            );
          });
        access.recordDispatch(identity, encrypted);
        owner();
        return { enabled: false, pending: false, receipt };
      } finally {
        submitting.delete(identity);
      }
    }
    const irn = records.find((r) => r.kind === "irn")?.number;
    if (
      !invoice ||
      invoice.kind !== "sale" ||
      invoice.status !== "issued" ||
      !irn ||
      records.some((r) => r.kind === "eway")
    )
      throw new Problem("Choose an issued sale with an active IRN and no e-way bill.", 409);
    if (data.irn !== irn)
      throw new Problem(
        "The invoice reference changed. Refresh the invoice before continuing.",
        409,
      );
    function checkReference(number: unknown) {
      if (ledger.revision(company) !== books.revision)
        throw new Problem("Refresh and review this invoice again.", 409);
      if (books.portalRecords?.some((r) => r.kind === "eway" && r.number === number && !r.inactive))
        throw new Problem(
          "This bill is already saved against another invoice. Check the number in the register and correct any entry mistake before continuing.",
          409,
        );
    }
    const gstin = invoice.company.taxId;
    const today = indiaDate();
    const withinLimit = Date.parse(today) - Date.parse(invoice.date) <= 180 * 86_400_000;
    const enabled =
      !!wrapped &&
      protection.supported &&
      books.company?.taxId === gstin &&
      inspectGstin(gstin).kind === "standard" &&
      invoice.date <= today &&
      withinLimit;
    // A local data-entry correction can be recorded again. A cancelled bill or
    // unresolved live cancellation always needs a portal check first.
    const canRecover = (number: unknown, date: unknown) =>
      typeof number === "string" &&
      typeof date === "string" &&
      date >= invoice.date &&
      date <= indiaDate() &&
      access.dispatch("cancel:" + number) === undefined &&
      !books.portalRecords?.some(
        (r) => r.kind === "eway" && r.number === number && r.inactive === "cancelled",
      );
    const previous = access.dispatch(irn);
    let pending = previous === null;
    if (previous) {
      const saved = fields(JSON.parse(await protection.unprotect(previous)));
      recheck();
      if (saved.company !== company || saved.invoiceId !== invoice.id || saved.irn !== irn)
        throw new Problem(
          "This IRN was already submitted for another invoice. Check the portal.",
          409,
        );
      const { number, date } = fields(saved.receipt);
      checkReference(number);
      pending = !canRecover(number, date);
      if (!pending && action === "ewayStatus")
        return { enabled, pending: false, receipt: saved.receipt };
    }
    if (action === "ewayStatus") return { enabled, pending };
    if (!withinLimit) throw new Problem("The invoice is more than 180 days old.");
    if (!enabled || approved !== true)
      throw new Problem("Review the GSTIN and approve this live request.", 403);
    if (data.revision !== books.revision)
      throw new Problem("Refresh and review this invoice again.", 409);
    const { username, password } = data;
    const shipment = shipmentTransport(data, invoice.date, today);
    if (
      typeof username !== "string" ||
      !/^[!-~]{1,128}$/.test(username) ||
      typeof password !== "string" ||
      !/^[!-~]{1,256}$/.test(password)
    )
      throw new Problem("Check your e-invoice API credentials.");
    const addresses = shipmentAddresses(data, invoice, shipment.distance);
    if (
      submitting.has(irn) ||
      (previous !== undefined && (!pending || data.checkedPortal !== true))
    )
      throw new Problem("A request already exists. Check the portal before continuing.", 409);
    submitting.add(irn);
    try {
      const token = await key();
      const latest = access.dispatch(irn);
      if (previous && latest) sameKey(previous, latest);
      else if (previous !== latest) throw new Problem("Check the latest e-way bill status.", 409);
      if (ledger.revision(company) !== books.revision)
        throw new Problem("Refresh and review this invoice again.", 409);
      // A crash or lost response must never cause an automatic second submission.
      const result = await api
        .generateFromIrn(
          token,
          { gstin, username, password, ...shipment, ...addresses, irn },
          beginDispatch(irn),
        )
        .catch(() => {
          throw new Problem("No confirmed result. Check the portal before you try again.", 502);
        });
      if (!canRecover(result.number, result.date))
        throw new Problem(
          "The bill date or cancellation status needs review. Check the portal before continuing.",
          409,
        );
      const receipt = {
        number: result.number,
        date: result.date,
        validThrough: result.validThrough,
        existing: result.existing,
        ...(!result.existing && { ...addresses, transport: shipment }),
        ...(!result.existing && shipment.vehicle && { vehicle: shipment.vehicle }),
      };
      const encrypted = await protection
        .protect(JSON.stringify({ company, invoiceId: invoice.id, irn, receipt }))
        .catch(() => {
          throw new Problem(
            "A bill was returned but Windows could not save it. Check the portal and record it manually.",
            503,
          );
        });
      access.recordDispatch(irn, encrypted);
      owner();
      checkReference(receipt.number);
      return { enabled, pending: false, receipt };
    } finally {
      submitting.delete(irn);
    }
  };
}
