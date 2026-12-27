import { useContext, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, ShieldCheck } from "lucide-react";
import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SignedInOwner } from "./AccessPanel";
import { displayDate, type Invoice, type ScreenProps } from "./books";
import { labelClass } from "./Common";
import { inspectGstin } from "./gstin";
import { gstRequest } from "./GstLookup";
import { manualGstPortals } from "./gstProvider";
import {
  dateWarning,
  eligible,
  prepareTransport,
  type Transport,
  type Mode,
} from "./ewayTransport";
import { InvoiceSummary, ShipmentFields, ShipmentReview } from "./EwayForm";
import { EwayMovement, MovementSummary } from "./EwayMovement";
import { validateMovementDistance, type ShipmentAddresses } from "./ewayAddress";
import { prepareMovement } from "./movementDraft";
import "./eway.css";

type Status = {
  enabled: boolean;
  pending: boolean;
  receipt?: ShipmentAddresses & {
    number: string;
    date: string;
    validThrough: string;
    existing: boolean;
    transport?: Transport;
    vehicle?: string;
  };
};

type Props = {
  p: ScreenProps;
  invoice: Invoice;
  irn: string;
  from?: "invoice" | "register" | "list";
};
const portal = manualGstPortals().find((item) => item.capability === "generateEwayBill");

export function EwayBill({ p, invoice, irn, from }: Props) {
  const owner = useContext(SignedInOwner);
  const companyId = p.books.company.id;
  const invoiceId = invoice.id;
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");

  const [working, setWorking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<Mode>("1");
  const [details, setDetails] = useState<Transport & ShipmentAddresses>();
  const [review, setReview] = useState(false);
  const [problem, setProblem] = useState("");

  const busy = p.busy || working;
  const receipt = status?.receipt;
  const period = p.route.page === "portal" && p.route.month ? { month: p.route.month } : {};
  const register = () => p.go({ page: "portal", invoiceId, ...period });
  function back() {
    if (from === "invoice") p.go({ page: "invoice", id: invoiceId });
    else if (from === "list") p.go({ page: "portal", ...period });
    else register();
  }
  useEffect(() => {
    if (!owner) return;
    let current = true;
    gstRequest<Status>(companyId, "ewayStatus", { invoiceId, irn }).then(
      (result) => {
        if (current) setStatus(result);
      },
      (cause) => {
        if (current)
          setError(
            (message) =>
              message ||
              (cause instanceof Error ? cause.message : "Could not check the bill status."),
          );
      },
    );
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retries recheck for a receipt after a lost response.
  }, [companyId, invoiceId, irn, attempt, owner]);

  useEffect(() => {
    function refresh() {
      if (working) return;
      setReview(false);
      setStatus(undefined);
      setError("");
      setAttempt((n) => n + 1);
    }
    window.addEventListener("raven-gst-change", refresh);
    return () => window.removeEventListener("raven-gst-change", refresh);
  }, [working]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || receipt) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    if (!eligible(invoice.date)) return setProblem(dateWarning);

    if (!review) {
      try {
        const addresses = prepareMovement(data, invoice);
        const transport = prepareTransport(data, mode, invoice.date);
        validateMovementDistance(addresses, transport.distance);
        setDetails({ ...addresses, ...transport });
        setProblem("");
        setReview(true);
      } catch (cause) {
        setProblem(cause instanceof Error ? cause.message : "Check the transport details.");
      }
      return;
    }
    if (!owner || !status?.enabled || !details) return;
    const checkedPortal = data.has("checkedPortal");
    if (!data.has("approved") || (status.pending && !checkedPortal)) return;
    setWorking(true);
    setError("");
    try {
      const request = gstRequest<Status>(companyId, "generate", {
        invoiceId,
        revision: p.books.revision,
        irn,
        ...details,
        username: String(data.get("apiUser")).trim(),
        password: String(data.get("apiPassword")),
        approved: true,
        checkedPortal,
      });
      form.reset();
      setStatus(await request);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm generation.");
      setStatus(undefined);
      setAttempt((n) => n + 1);
    } finally {
      form.reset();
      setWorking(false);
      setReview(false);
    }
  }

  async function save() {
    if (!receipt || busy) return;
    setWorking(true);
    setError("");
    const { number, date, validThrough, vehicle, dispatchFrom, shipTo, shipToOnIrn } = receipt;
    try {
      await p.save({
        type: "recordPortal",
        kind: "eway",
        invoiceId,
        number,
        date,
        validThrough,
        ...(vehicle && { vehicle }),
        ...(receipt.existing === false && receipt.transport && { transport: receipt.transport }),
        ...(!receipt.existing &&
          (dispatchFrom || shipTo || shipToOnIrn) && {
            movement: {
              ...(dispatchFrom && { dispatchFrom }),
              ...(shipTo && { shipTo }),
              ...(shipToOnIrn && { shipToOnIrn }),
            },
          }),
      });
      if (from) back();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the reference.");
    } finally {
      setWorking(false);
    }
  }

  const blocked = !eligible(invoice.date)
    ? dateWarning
    : invoice.company.taxId !== p.books.company.taxId ||
        inspectGstin(invoice.company.taxId).kind !== "standard"
      ? "Check the seller GSTIN. It must be valid and match the current company."
      : "";
  const notice = (
    <>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {owner &&
        !status &&
        (error ? (
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Check status again
          </Button>
        ) : (
          <small role="status">Checking for a saved receipt…</small>
        ))}
      {receipt ? (
        <div className="grid justify-items-start gap-3" role="status">
          <h2>{receipt.existing ? "Existing bill found" : "E-way bill generated"}</h2>
          <strong className="text-lg">{receipt.number}</strong>
          <p>
            Issued {displayDate(receipt.date)} · Valid through {displayDate(receipt.validThrough)}
          </p>
          {receipt.vehicle && <p>Vehicle {receipt.vehicle}</p>}
          {receipt.existing ? (
            <p>
              Check the original route and vehicle on the portal. The details you entered were not
              applied.
            </p>
          ) : (
            (receipt.dispatchFrom || receipt.shipTo || receipt.shipToOnIrn) && (
              <MovementSummary addresses={receipt} invoice={invoice} />
            )
          )}
          <Button disabled={busy} onClick={save}>
            {working ? "Saving…" : "Save reference"}
          </Button>
        </div>
      ) : (
        <>
          {status?.pending && (
            <div className="portal-warnings" role="alert">
              <strong>Earlier request unresolved</strong>
              <p>
                Check the{" "}
                {portal && (
                  <a
                    className="underline"
                    href={portal.href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    official e-way bill portal
                  </a>
                )}{" "}
                before retrying. If a bill exists, record it in the register.
              </p>
              {from && <InlineButton onClick={register}>Open register</InlineButton>}
            </div>
          )}
          {blocked && <p className="portal-warnings">{blocked}</p>}
        </>
      )}
    </>
  );
  if (!from)
    return p.member ? null : (
      <div className="portal-entry grid justify-items-start gap-3">
        {notice}
        {!receipt && !blocked && (!owner || status) && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => p.go({ page: "portal", invoiceId, generateFrom: "register", ...period })}
          >
            {status?.pending ? "Review before retrying" : "Generate from IRN"} <ArrowRight />
          </Button>
        )}
      </div>
    );
  return (
    <>
      <div>
        <InlineButton tone="muted" disabled={working} onClick={back}>
          <ArrowLeft size={14} />
          {from === "invoice" ? "Invoice " + invoice.number : "E-invoice & e-way bills"}
        </InlineButton>
      </div>
      <header className="ew-between ew-header">
        <h1>{receipt ? "E-way bill receipt" : "Generate e-way bill"}</h1>
        {!receipt && (
          <div className="ew-steps">
            <span aria-current={!review ? "step" : undefined}>
              {review ? <Check size={14} /> : "1"} Shipment
            </span>
            <ArrowRight size={14} />
            <span aria-current={review ? "step" : undefined}>2 Review</span>
          </div>
        )}
      </header>
      <div className="ew-layout">
        <div className="portal-panel ew-edit">
          {notice}
          {!receipt && !blocked && (
            <>
              {review && (!owner || (status && !status.enabled)) && (
                <div className="ew-setup">
                  <p>
                    {owner
                      ? "Connect GSTINAPI.in to submit this shipment."
                      : "Set an owner passphrase and connect GSTINAPI.in to submit."}
                  </p>
                  <InlineButton onClick={() => p.go({ page: "settings", section: "gstProvider" })}>
                    Set up GST provider
                  </InlineButton>
                </div>
              )}
              <form
                key={review ? "review" : "details"}
                autoComplete="off"
                onSubmit={generate}
                onChange={() => setProblem("")}
                onClick={(e) => {
                  if (
                    problem &&
                    e.target instanceof Element &&
                    e.target.closest('button[type="button"]')
                  )
                    setProblem("");
                }}
              >
                {review && details ? (
                  <>
                    <ShipmentReview
                      details={details}
                      busy={busy}
                      edit={() => {
                        setProblem("");
                        setReview(false);
                      }}
                    />
                    <MovementSummary addresses={details} invoice={invoice} />
                    {owner && status?.enabled && (
                      <section className="ew-section">
                        <h3>
                          <ShieldCheck size={17} /> E-invoice API credentials
                        </h3>
                        <p>
                          Use the API login for {invoice.company.taxId}. Raven sends it to
                          GSTINAPI.in once and does not save it.
                        </p>
                        <div className="ew-pair">
                          <label className={labelClass}>
                            API username
                            <Input
                              nativeInput
                              disabled={working}
                              required
                              type="password"
                              name="apiUser"
                              maxLength={128}
                              autoComplete="new-password"
                              pattern=".*\S.*"
                            />
                          </label>
                          <label className={labelClass}>
                            API password
                            <Input
                              nativeInput
                              disabled={working}
                              required
                              type="password"
                              name="apiPassword"
                              maxLength={256}
                              autoComplete="new-password"
                            />
                          </label>
                        </div>
                        {status?.pending && (
                          <label className="ew-check">
                            <input
                              disabled={working}
                              type="checkbox"
                              required
                              name="checkedPortal"
                              className="mt-1"
                            />
                            I checked the official portal and found no bill for this IRN.
                          </label>
                        )}
                        <label className="ew-check">
                          <input
                            disabled={working}
                            type="checkbox"
                            required
                            name="approved"
                            className="mt-1"
                          />
                          I checked the IRN, dispatch and delivery addresses and transport details.
                          I authorize live generation through GSTINAPI.in. Charges may apply.
                        </label>
                      </section>
                    )}
                  </>
                ) : (
                  <>
                    <EwayMovement invoice={invoice} contacts={p.books.parties} initial={details} />
                    <ShipmentFields
                      invoice={invoice}
                      contacts={p.books.parties}
                      mode={mode}
                      change={(id) => {
                        setMode(id);
                        setProblem("");
                      }}
                      details={details}
                    />
                  </>
                )}
                {problem && (
                  <p role="alert" className="text-destructive">
                    {problem}
                  </p>
                )}
                <footer className="ew-between">
                  <Button type="button" variant="ghost-muted" disabled={working} onClick={back}>
                    Cancel
                  </Button>
                  <Button
                    size="lg"
                    type="submit"
                    disabled={busy || (review && (!owner || !status?.enabled))}
                  >
                    {working ? (
                      "Submitting…"
                    ) : review ? (
                      "Generate live e-way bill"
                    ) : (
                      <>
                        Review details <ArrowRight />
                      </>
                    )}
                  </Button>
                </footer>
              </form>
            </>
          )}
        </div>
        <InvoiceSummary invoice={invoice} irn={irn} />
      </div>
    </>
  );
}
