import { useState, useContext, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SignedInOwner } from "./AccessPanel";
import { gstRequest } from "./GstLookup";
import { ControlSelect } from "./ControlSelect";
import { PortalStep } from "./PortalStep";
import type { Invoice, ScreenProps } from "./books";
import { changeRequest, operations, type Operation } from "./ewayChange";

type Props = { p: ScreenProps; invoice: Invoice };
type Receipt = {
  irn?: string;
  ackNo?: string;
  ackDate?: string;
  signedQr?: string;
  signedInvoice?: string;
  existing?: boolean;
  number?: string;
  date?: string;
  validThrough?: string;
  count?: number;
  transporter?: string;
};
type Status = { enabled: boolean; pending: boolean; receipt?: Receipt };

export function LiveRequest({
  p,
  invoice,
  cities,
  change,
  recorded,
}: { cities?: string[]; change?: Record<string, unknown>; recorded?: string } & Props) {
  const owner = useContext(SignedInOwner);
  const [status, set] = useState<Status>();
  const [error, fail] = useState("");
  const [busy, work] = useState(false);
  const company = p.books.company.id,
    invoiceId = invoice.id;
  useEffect(() => {
    if (!owner) return;
    const ctrl = new AbortController();
    void gstRequest<Status>(
      company,
      change ? "changeStatus" : "irnStatus",
      { ...change, invoiceId },
      ctrl.signal,
    ).then(set, () => {
      if (!ctrl.signal.aborted) fail("Unable to check receipt. Check the portal.");
    });
    return () => ctrl.abort();
  }, [owner, company, invoiceId, change]);
  if (!owner) return null;
  const receipt = status?.receipt;
  if (receipt) {
    const { irn, signedQr, ackDate, ackNo } = receipt;
    if (recorded && irn?.toLowerCase() !== recorded.toLowerCase())
      return <p>Saved receipt differs from this reference. Check the portal.</p>;
    if (!irn)
      return (
        <div>
          <strong>Provider receipt</strong>
          <dl className="grid grid-cols-2 gap-2 my-3">
            {Object.entries(receipt).map(([name, value]) => (
              <div key={name}>
                <dt className="text-xs text-muted-foreground">
                  {{
                    number: "Bill",
                    date: "Date",
                    validThrough: "Valid through",
                    count: "Bills included",
                    transporter: "Transporter",
                  }[name] ?? name}
                </dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
          Local bill details remain unchanged. Verify the latest status on the portal.
        </div>
      );
    return (
      <div className="irn-review">
        <strong>{receipt.existing ? "Existing IRN returned" : "IRN issued"}</strong>
        {irn}
        <p>
          Acknowledgement {ackNo} · {ackDate}
        </p>
        {signedQr && new TextEncoder().encode(signedQr).length <= 2900 && (
          <QRCodeSVG value={signedQr} size={300} marginSize={4} level="L" />
        )}
        <p>
          Provider QR. Verify the signature and invoice details with the official verifier before
          use.
        </p>
        <Button
          variant="outline"
          onClick={() => {
            const a = document.createElement("a");
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(receipt)], { type: "application/json" }),
            );
            a.href = url;
            a.download = "IRN-" + irn + ".json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
          }}
        >
          Download signed receipt
        </Button>
        {!recorded && ackDate && (
          <Button
            disabled={busy || p.busy}
            onClick={async () => {
              work(true);
              try {
                await p.save({
                  type: "recordPortal",
                  kind: "irn",
                  invoiceId,
                  number: irn,
                  date: ackDate.slice(0, 10).replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$2-$1"),
                  ...(ackNo && { ack: ackNo }),
                });
              } catch {
                fail("Could not save. Check your register.");
              } finally {
                work(false);
              }
            }}
          >
            I verified this IRN · Save reference
          </Button>
        )}
        {error}
      </div>
    );
  }
  if (status?.pending)
    return <p>Submission pending or uncertain. Check the portal. Repeat submission blocked.</p>;
  if (recorded) return null;
  if (!status?.enabled)
    return (
      <p>
        {error ||
          (status
            ? "Connect GSTINAPI.in in Settings for live requests."
            : "Checking for a receipt…")}
      </p>
    );
  return (
    <form
      className="irn-review"
      autoComplete="off"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const form = new FormData(e.currentTarget);
        e.currentTarget.reset();
        work(true);
        fail("");
        try {
          set(
            await gstRequest<Status>(company, change ? "changeEway" : "generateIrn", {
              ...change,
              invoiceId,
              revision: p.books.revision,
              gstin: invoice.company.taxId,
              sellerCity: cities?.[0],
              buyerCity: cities?.[1],
              username: form.get("username"),
              password: form.get("password"),
              approved: true,
            }),
          );
        } catch (e) {
          fail((e as Error).message + " Check the portal before continuing.");
        } finally {
          work(false);
        }
      }}
    >
      <strong>
        Live {change ? "e-way bill" : "e-invoice"} API · {invoice.company.taxId}
      </strong>
      <Input name="username" required aria-label="API username" placeholder="API username" />
      <Input
        name="password"
        required
        type="password"
        autoComplete="new-password"
        aria-label="API password"
        placeholder="API password"
      />
      <label>
        <input required type="checkbox" /> I reviewed the details, verified portal status and
        authorize this live request and applicable charges.
      </label>
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={busy || p.busy}>
        {busy ? "Submitting…" : change ? "Confirm live change" : "Confirm and generate IRN"}
      </Button>
    </form>
  );
}

const choices: Record<string, Record<string, string>> = {
  reason_code: { "1": "Breakdown", "2": "Transshipment", "3": "Other", "4": "First entry" },
  extension_reason_code: {
    "1": "Natural calamity",
    "2": "Law and order",
    "4": "Transshipment",
    "5": "Accident",
    "99": "Other",
  },
  consignment_status: { M: "In movement", T: "In transit" },
  transit_type: { R: "R", W: "W", O: "O" },
};
export function BillChanges({ p, invoice, number }: Props & { number: string }) {
  const owner = useContext(SignedInOwner);
  const [open, toggle] = useState(false);
  const [mode, move] = useState("M");
  const [edit, restore] = useState<Record<string, string>>({});
  const [operation, select] = useState<Operation>("update-vehicle");
  const [details, set] = useState<Record<string, string>>();
  const [error, fail] = useState("");
  if (!owner || number.length !== 12) return null;
  const fields: Record<string, string> =
    operation === "update-transporter"
      ? { transporter_id: "New transporter GSTIN or TRANSIN" }
      : {
          from_place: "Current place",
          from_state: "State code",
          vehicle_no: "Vehicle number",
          ...(operation === "consolidated"
            ? { other_bills: "Other bill numbers, comma separated" }
            : operation === "update-vehicle"
              ? {
                  reason_code: "Reason for vehicle change",
                  reason_remark: "Reason",
                }
              : {
                  from_pincode: "Current PIN",
                  remaining_distance: "Remaining km",
                  extension_reason_code: "Reason for extension",
                  extension_remark: "Reason",
                  consignment_status: "Consignment status",
                  transit_type: "Transit type",
                }),
        };
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          restore({});
          move("M");
          toggle(true);
          set(undefined);
          fail("");
        }}
      >
        Manage bill
      </Button>
      {open && (
        <PortalStep
          step={details ? "2 of 2 · Review change" : "1 of 2 · Choose a change"}
          title={"Manage bill · " + number}
          close={() => toggle(false)}
        >
          <div className="irn-review">
            {details ? (
              <>
                <strong>{operations[operation]}</strong>
                <dl className="grid grid-cols-2 gap-3">
                  {Object.entries(details).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-muted-foreground">{fields[k]}</dt>
                      <dd>{choices[k]?.[v] ?? v}</dd>
                    </div>
                  ))}
                </dl>
                <Button
                  variant="outline"
                  onClick={() => {
                    restore(details);
                    set(undefined);
                  }}
                >
                  Edit details
                </Button>
                <LiveRequest p={p} invoice={invoice} change={{ operation, number, details }} />
              </>
            ) : (
              <>
                <ControlSelect
                  aria-label="Bill operation"
                  value={operation}
                  onChange={(e) => {
                    restore({});
                    move("M");
                    select(e.target.value as Operation);
                    fail("");
                  }}
                >
                  {Object.entries(operations).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </ControlSelect>
                {operation === "extend-validity" && (
                  <p>Check the portal to confirm the extension window before submitting.</p>
                )}
                <form
                  className="irn-review portal-fields"
                  key={operation}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<
                      string,
                      string
                    >;
                    try {
                      changeRequest(operation, number, values);
                      set(values);
                    } catch (e) {
                      fail((e as Error).message);
                    }
                  }}
                >
                  {Object.entries(fields)
                    .filter(
                      ([name]) =>
                        operation !== "extend-validity" ||
                        name !== (mode === "M" ? "transit_type" : "vehicle_no"),
                    )
                    .map(([name, label]) => (
                      <label key={name}>
                        {label}
                        {choices[name] ? (
                          <ControlSelect
                            aria-label={label}
                            name={name}
                            required
                            defaultValue={edit[name] ?? (name === "consignment_status" ? mode : "")}
                            onChange={(e) => {
                              if (name === "consignment_status") move(e.target.value);
                            }}
                          >
                            {name !== "consignment_status" && <option value="">Select…</option>}
                            {Object.entries(choices[name]!).map(([value, text]) => (
                              <option key={value} value={value}>
                                {text}
                              </option>
                            ))}
                          </ControlSelect>
                        ) : (
                          <Input
                            name={name}
                            required
                            defaultValue={edit[name] ?? ""}
                            maxLength={name === "other_bills" ? 700 : 50}
                          />
                        )}
                      </label>
                    ))}
                  {error && <p role="alert">{error}</p>}
                  <Button type="submit">Review change</Button>
                </form>
              </>
            )}
          </div>
        </PortalStep>
      )}
    </>
  );
}
