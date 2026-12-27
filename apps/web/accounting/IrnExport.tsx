import { LiveRequest } from "./LiveRequest";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Modal } from "./Common";
import { money, type Invoice, type ScreenProps } from "./books";
import { irnChecks, prepareIrn } from "./irnRequest";

export function IrnExport({
  p,
  invoice,
  seller,
  disabled,
}: {
  p: ScreenProps;
  invoice: Invoice;
  seller: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cities, setCities] = useState(["", ""]);
  const [json, setJson] = useState("");
  const [error, setError] = useState("");
  const issues = irnChecks(invoice, seller);
  function close() {
    setOpen(false);
    setJson("");
    setError("");
  }
  function download() {
    const a = document.createElement("a");
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.href = url;
    a.download = invoice.number.replaceAll("/", "-") + "-INV-01.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    close();
  }
  return (
    <div className="mt-3">
      <Button variant="outline" size="compact" disabled={disabled} onClick={() => setOpen(true)}>
        Prepare e-invoice
      </Button>
      {open && (
        <Modal title={"Prepare e-invoice · " + invoice.number} close={close}>
          <div className="irn-review">
            <p>
              Regular domestic B2B sales only. Confirm eligibility, reporting deadline, GSTINs and
              that no IRN exists. Use the portal for reverse charge, SEZ or special supplies.
            </p>
            {issues.length ? (
              <ul className="list-disc pl-5 text-loss">
                {Array.from(new Set(issues)).map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            ) : json ? (
              <>
                <strong>
                  {invoice.items.length} lines · GST {money(invoice.tax)} · Total{" "}
                  {money(invoice.total)}
                </strong>
                <pre tabIndex={0}>{json}</pre>
                <p>
                  Check each line, tax split and address. This file contains business data.
                  Downloading sends nothing and creates no IRN. After registration, use Add IRN to
                  record the reference.
                </p>
                <div className="ac-row">
                  <Button variant="outline" onClick={() => setJson("")}>
                    Edit localities
                  </Button>
                  <Button disabled={disabled} onClick={download}>
                    Download INV-01 JSON
                  </Button>
                </div>
                <LiveRequest p={p} invoice={invoice} cities={cities} />{" "}
              </>
            ) : (
              <>
                {[invoice.company, invoice.party].map((d, n) => (
                  <label key={d === invoice.company ? "seller" : "buyer"}>
                    <strong>
                      {n ? "Buyer" : "Seller"} · {d.name}
                    </strong>
                    <br />
                    {d.taxId} · {d.address}
                    <Input
                      aria-label={n ? "Buyer locality" : "Seller locality"}
                      placeholder="City or locality"
                      value={cities[n]}
                      maxLength={50}
                      onChange={(e) =>
                        setCities(cities.map((v, index) => (index === n ? e.target.value : v)))
                      }
                    />
                  </label>
                ))}
                {error && (
                  <p role="alert" className="text-loss">
                    {error}
                  </p>
                )}
                <Button
                  disabled={disabled}
                  onClick={() => {
                    try {
                      setJson(
                        JSON.stringify(
                          prepareIrn(invoice, seller, cities[0]!, cities[1]!).payload,
                          null,
                          2,
                        ),
                      );
                      setError("");
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Review INV-01 JSON
                </Button>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
