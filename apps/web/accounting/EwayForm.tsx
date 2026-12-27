import { useState } from "react";
import { ArrowRight, FileText, Plane, Ship, TrainFront, Truck } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { type Invoice, type Party, displayDate, money } from "./books";
import { Copy, labelClass } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { DateField } from "./DateField";
import { modes, type Mode, type Transport } from "./ewayTransport";
import { indiaDate } from "./portal";

const icons = { "1": Truck, "2": TrainFront, "3": Plane, "4": Ship };
const documents = {
  "1": "Lorry receipt",
  "2": "Railway receipt",
  "3": "Air waybill",
  "4": "Bill of lading",
};

export function InvoiceSummary({ invoice, irn }: { invoice: Invoice; irn: string }) {
  return (
    <aside className="ew-summary portal-panel" aria-label="Details from invoice">
      <header className="ew-between">
        <div>
          <small>Sales invoice</small>
          <h2>{invoice.number}</h2>
        </div>
        <div className="text-right">
          <small>Invoice date</small>
          <strong>{displayDate(invoice.date)}</strong>
        </div>
      </header>
      <div className="ew-stops">
        {[invoice.company, invoice.party].map((party, i) => (
          <div key={party.id}>
            <small>{i ? "Bill to" : "Bill from"}</small>
            <strong>{party.name}</strong>
            <p>{party.address || "Address missing from invoice"}</p>
            {party.taxId && <p className="font-mono text-xs">{party.taxId}</p>}
          </div>
        ))}
      </div>
      {invoice.shipTo?.trim() && invoice.shipTo.trim() !== invoice.party.address.trim() && (
        <div>
          <small>Ship to on invoice</small>
          <p>{invoice.shipTo}</p>
        </div>
      )}
      <div className="ew-lines">
        <div className="ew-between">
          <small>Items ({invoice.items.length})</small>
          <small>Qty</small>
        </div>
        <ul>
          {invoice.items.map((item, i) => (
            // oxlint-disable-next-line react/no-array-index-key -- Issued invoice lines are immutable and may repeat.
            <li className="ew-between" key={i}>
              <div>
                {item.description}
                {item.hsn && <small>HSN/SAC {item.hsn}</small>}
              </div>
              <span className="shrink-0">
                {item.quantity} {item.unit}
              </span>
            </li>
          ))}
        </ul>
        <div className="ew-between">
          <span>Subtotal</span>
          <span>{money(invoice.subtotal)}</span>
        </div>
        <div className="ew-between">
          <span>GST</span>
          <span>{money(invoice.tax)}</span>
        </div>
        <div className="ew-between ew-total">
          <strong>Invoice total</strong>
          <strong>{money(invoice.total)}</strong>
        </div>
      </div>
      <div>
        <div className="ew-between">
          <small>Invoice reference number</small>
          <Copy value={irn} />
        </div>
        <p className="mt-1 font-mono text-xs break-all">{irn}</p>
      </div>
    </aside>
  );
}

function Transporter({
  contacts,
  details,
}: {
  contacts: readonly Party[];
  details: Transport | undefined;
}) {
  const [name, setName] = useState(details?.transporterName ?? "");
  const [gstin, setGstin] = useState(details?.transporterId ?? "");
  const [query, setQuery] = useState("");
  const [linked, setLinked] = useState(
    () => !!name && !!gstin && contacts.some((c) => c.name === name && c.taxId === gstin),
  );
  const results =
    query.length < 2
      ? []
      : contacts
          .filter(
            (c) =>
              c.name.length <= 100 &&
              (c.name.toLowerCase().includes(query) || c.taxId.toLowerCase().includes(query)),
          )
          .slice(0, 4);
  return (
    <div className="ew-section">
      <h3>
        Transporter <small>Optional</small>
      </h3>
      <div className="ew-pair">
        <label className={labelClass}>
          Transporter name
          <Input
            nativeInput
            size="lg"
            name="transporterName"
            maxLength={100}
            value={name}
            placeholder="Search or enter a name"
            onChange={(e) => {
              if (linked) {
                setGstin("");
                setLinked(false);
              }
              setName(e.target.value);
              setQuery(e.target.value.trim().toLowerCase());
            }}
          />
        </label>
        <label className={labelClass}>
          Transporter GSTIN
          <Input
            nativeInput
            size="lg"
            name="transporterId"
            maxLength={15}
            className="uppercase"
            value={gstin}
            onChange={(e) => {
              if (linked) {
                setName("");
                setLinked(false);
              }
              setGstin(e.target.value.toUpperCase());
              setQuery(e.target.value.trim().toLowerCase());
            }}
          />
        </label>
      </div>
      {results.length > 0 && (
        <div className="ew-matches">
          <small>Use a saved contact</small>
          {results.map((c) => (
            <button
              type="button"
              className="ew-between"
              key={c.id}
              onClick={() => {
                setName(c.name);
                setGstin(c.taxId);
                setLinked(!!c.taxId);
                setQuery("");
              }}
            >
              <span>{c.name}</span>
              <span>{c.taxId || "No GSTIN"}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ShipmentFields({
  invoice,
  contacts,
  mode,
  change,
  details,
}: {
  invoice: Invoice;
  contacts: readonly Party[];
  mode: Mode;
  change: (id: Mode) => void;
  details: Transport | undefined;
}) {
  const [manual, setManual] = useState(!!details?.distance);
  const [roadDoc, setRoadDoc] = useState(details?.mode === "1" && !!details.documentNo);
  const road = mode === "1";
  const initial = mode === details?.mode ? details : undefined;
  return (
    <>
      <fieldset className="ew-section">
        <legend className="w-full">
          <span className="ew-between">
            Transport mode <small>Today · {displayDate(indiaDate())} IST</small>
          </span>
        </legend>
        <div className="ew-modes">
          {(Object.keys(modes) as Mode[]).map((id) => {
            const Icon = icons[id];
            return (
              <button key={id} type="button" aria-pressed={mode === id} onClick={() => change(id)}>
                <Icon size={18} aria-hidden="true" />
                {modes[id]}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="ew-section">
        {road && (
          <div className="ew-pair">
            <label className={labelClass}>
              Vehicle number
              <Input
                nativeInput
                size="lg"
                required
                name="vehicle"
                defaultValue={initial?.vehicle}
                maxLength={32}
                placeholder="KA 01 AB 1234"
                className="uppercase"
              />
            </label>
            <label className={labelClass}>
              Vehicle type
              <ControlSelect
                aria-label="Vehicle type"
                name="vehicleType"
                defaultValue={initial?.vehicleType ?? "R"}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="R">Regular</option>
                <option value="O">Over-dimensional</option>
              </ControlSelect>
            </label>
          </div>
        )}
        {road && (
          <label className="ew-check">
            <input
              type="checkbox"
              checked={roadDoc}
              onChange={(e) => setRoadDoc(e.target.checked)}
            />
            Add a lorry receipt (LR)
          </label>
        )}
        {(!road || roadDoc) && (
          <div className="ew-pair" key={mode}>
            <label className={labelClass}>
              {documents[mode]} number
              <Input
                nativeInput
                size="lg"
                name="documentNo"
                required
                defaultValue={initial?.documentNo}
                maxLength={15}
              />
            </label>
            <label className={labelClass}>
              Document date
              <DateField
                name="documentDate"
                size="lg"
                required
                min={invoice.date}
                max={indiaDate()}
                defaultValue={initial?.documentDate ?? indiaDate()}
              />
            </label>
          </div>
        )}
      </div>
      <div className="ew-section">
        <div className="ew-between">
          <h3>Distance</h3>
          <div className="ew-switch">
            <button type="button" aria-pressed={!manual} onClick={() => setManual(false)}>
              Automatic
            </button>
            <button type="button" aria-pressed={manual} onClick={() => setManual(true)}>
              Enter km
            </button>
          </div>
        </div>
        {manual ? (
          <label className={labelClass}>
            Distance in km
            <Input
              nativeInput
              required
              name="distance"
              type="number"
              min={1}
              max={4000}
              step={1}
              defaultValue={details?.distance || ""}
            />
          </label>
        ) : (
          <>
            <input type="hidden" name="distance" value="0" />
            <p>The portal calculates distance using the dispatch and delivery PIN codes.</p>
          </>
        )}
      </div>
      <Transporter contacts={contacts} details={details} />
    </>
  );
}

export function ShipmentReview({
  details,
  edit,
  busy,
}: {
  details: Transport;
  edit: () => void;
  busy: boolean;
}) {
  return (
    <div className="ew-section">
      <div className="ew-between">
        <h3>
          {modes[details.mode]} <ArrowRight size={14} aria-hidden="true" />{" "}
          {details.distance ? details.distance + " km" : "Automatic distance"}
        </h3>
        <Button variant="outline" size="sm" type="button" disabled={busy} onClick={edit}>
          Edit details
        </Button>
      </div>
      {details.vehicle && (
        <p>
          Vehicle <strong>{details.vehicle}</strong> ·{" "}
          {details.vehicleType === "O" ? "Over-dimensional" : "Regular"}
        </p>
      )}
      {details.documentDate && (
        <p className="flex items-center gap-2">
          <FileText size={15} aria-hidden="true" />
          {documents[details.mode]} {details.documentNo} · {displayDate(details.documentDate)}
        </p>
      )}
      {(details.transporterName || details.transporterId) && (
        <p>
          Transporter {[details.transporterName, details.transporterId].filter(Boolean).join(" / ")}
        </p>
      )}
    </div>
  );
}
