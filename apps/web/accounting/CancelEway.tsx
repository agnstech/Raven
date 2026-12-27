import { useContext, useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SignedInOwner } from "./AccessPanel";
import { displayDate, type Invoice, type ScreenProps } from "./books";
import { labelClass, Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { gstRequest } from "./GstLookup";
import { manualGstPortals } from "./gstProvider";
import type { PortalRecord } from "./portal";

type Props = { p: ScreenProps; invoice: Invoice; record: PortalRecord };
type Status = {
  enabled: boolean;
  pending: boolean;
  receipt?: { number: string; date: string; reasonCode: string; remark: string };
};

const reasons: Record<string, string> = {
  "1": "Duplicate",
  "2": "Order cancelled",
  "3": "Data entry mistake",
  "4": "Others",
};

export function CancelEway(props: Props) {
  const owner = useContext(SignedInOwner);
  if (!owner || props.invoice.kind !== "sale" || props.invoice.status !== "issued") return null;
  return <OwnerCancellation {...props} />;
}

function OwnerCancellation({ p, invoice, record }: Props) {
  const companyId = p.books.company.id;
  const invoiceId = invoice.id;
  const { number } = record;
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const busy = working || p.busy;
  const receipt = status?.receipt;

  useEffect(() => {
    if (working || receipt) return;
    let controller: AbortController | undefined;
    function refresh() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      setOpen(false);
      setStatus(undefined);
      gstRequest<Status>(companyId, "cancelStatus", { invoiceId, number }, signal).then(
        (result) => {
          if (!signal.aborted) setStatus(result);
        },
        () => {
          if (!signal.aborted)
            setError("Could not check cancellation status. Reopen this invoice to retry.");
        },
      );
    }
    refresh();
    window.addEventListener("raven-gst-change", refresh);
    return () => {
      controller?.abort();
      window.removeEventListener("raven-gst-change", refresh);
    };
  }, [companyId, invoiceId, number, working, receipt]);

  async function cancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !status?.enabled || receipt) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const checkedPortal = data.has("checkedPortal");
    const reasonCode = String(data.get("reasonCode") ?? "");
    const remark = String(data.get("remark") ?? "").trim();
    if (!data.has("approved") || (status.pending && !checkedPortal)) return;
    if (!reasons[reasonCode]) return setError("Choose a cancellation reason.");
    if (remark.length < 3 || remark.length > 50)
      return setError("Enter a remark of 3 to 50 characters.");
    setWorking(true);
    setError("");
    try {
      const request = gstRequest<Status>(companyId, "cancelEway", {
        invoiceId,
        number,
        revision: p.books.revision,
        username: String(data.get("apiUser")).trim(),
        password: String(data.get("apiPassword")),
        reasonCode,
        remark,
        approved: true,
        checkedPortal,
      });
      form.reset();
      const result = await request;
      setStatus(result);
      if (!result.receipt) setError("Cancellation unconfirmed. Check the portal before retrying.");
    } catch (cause) {
      setStatus(undefined);
      setError(
        cause instanceof Error ? cause.message : "Cancellation unconfirmed. Check the portal.",
      );
    } finally {
      setWorking(false);
      setOpen(false);
    }
  }

  async function save() {
    if (busy || !receipt || receipt.number !== number) return;
    setWorking(true);
    setError("");
    try {
      await p.save({
        type: "retirePortal",
        id: record.id,
        inactive: "cancelled",
        reason: `Portal cancellation on ${receipt.date} · ${reasons[receipt.reasonCode] ?? receipt.reasonCode} · ${receipt.remark}`,
      });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save cancellation. Try saving again.",
      );
    } finally {
      setWorking(false);
    }
  }

  const alert = error && (
    <p role="alert" className="text-destructive">
      {error}
    </p>
  );
  return (
    <div className="mt-2 grid justify-items-start gap-2 text-[13px] wrap-anywhere">
      {!open && alert}
      {status?.pending && (
        <p className="portal-warnings" role="alert">
          Cancellation unconfirmed. Check the{" "}
          <a
            className="underline"
            href={manualGstPortals().find((p) => p.capability === "generateEwayBill")?.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            official portal
          </a>{" "}
          before moving goods, retrying or changing the local record.
        </p>
      )}
      {receipt ? (
        receipt.number === number ? (
          <>
            <p role="status">
              Portal cancelled {number} on {receipt.date}. Save this cancellation before leaving.
            </p>
            <p>
              {reasons[receipt.reasonCode]} · {receipt.remark}
            </p>
            <Button size="sm" disabled={busy} onClick={save}>
              Save cancellation
            </Button>
          </>
        ) : (
          <p role="alert">Receipt number mismatch. Check the official portal.</p>
        )
      ) : status?.enabled ? (
        <>
          <Button
            size="sm"
            variant="destructive-outline"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={() => {
              setError("");
              setOpen(true);
            }}
          >
            Cancel e-way bill
          </Button>
          {open &&
            createPortal(
              <Modal
                title="Cancel e-way bill"
                close={() => {
                  if (!working) {
                    setOpen(false);
                    setError("");
                  }
                }}
              >
                <form
                  autoComplete="off"
                  onSubmit={cancel}
                  className="grid gap-3 text-[13px] leading-5"
                >
                  <section className="rounded-lg bg-background p-3 wrap-anywhere">
                    <strong>
                      E-way bill {number} · {displayDate(record.date)}
                    </strong>
                    <p>
                      Invoice {invoice.number} · {displayDate(invoice.date)}
                    </p>
                    <p>Seller GSTIN · {invoice.company.taxId}</p>
                    <p>
                      {invoice.party.name} · {invoice.party.taxId || "Unregistered"}
                    </p>
                  </section>
                  <p>
                    Only the generator can cancel within 24 hours of generation. Cancellation is
                    blocked after verification in transit.
                  </p>
                  <label className={labelClass}>
                    Cancellation reason
                    <ControlSelect
                      name="reasonCode"
                      aria-label="Cancellation reason"
                      aria-required="true"
                      defaultValue=""
                    >
                      <option value="">Choose a reason</option>
                      {Object.entries(reasons).map(([code, label]) => (
                        <option key={code} value={code}>
                          {label}
                        </option>
                      ))}
                    </ControlSelect>
                  </label>
                  <label className={labelClass}>
                    Remark (3–50 characters)
                    <Input nativeInput name="remark" required minLength={3} maxLength={50} />
                  </label>
                  <p>
                    Use e-way bill API credentials, distinct from e-invoice credentials. Raven sends
                    them to GSTINAPI.in for this request only and does not save them.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className={labelClass}>
                      E-way bill API username
                      <Input
                        nativeInput
                        name="apiUser"
                        required
                        autoComplete="off"
                        spellCheck={false}
                        pattern=".*\S.*"
                      />
                    </label>
                    <label className={labelClass}>
                      E-way bill API password
                      <Input
                        nativeInput
                        name="apiPassword"
                        type="password"
                        required
                        autoComplete="new-password"
                      />
                    </label>
                  </div>
                  {status.pending && (
                    <label>
                      <input type="checkbox" name="checkedPortal" required /> I checked the official
                      portal and this bill is still active.
                    </label>
                  )}
                  <label>
                    <input type="checkbox" name="approved" required /> I confirm live cancellation
                    of e-way bill {number} on the portal. This cannot be undone. Provider charges
                    may apply.
                  </label>
                  {alert}
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={working}
                      onClick={() => {
                        setOpen(false);
                        setError("");
                      }}
                    >
                      Back
                    </Button>
                    <Button type="submit" variant="destructive-outline" disabled={busy}>
                      {working ? "Cancelling…" : "Confirm live cancellation"}
                    </Button>
                  </div>
                </form>
              </Modal>,
              document.body,
            )}
        </>
      ) : (
        status && (
          <small>
            Live cancellation unavailable. Check GSTINAPI.in in Settings and confirm eligibility on
            the official portal.
          </small>
        )
      )}
    </div>
  );
}
