import { useId, useRef, useState } from "react";
import { MapPin, Warehouse } from "lucide-react";
import { Input } from "~/components/ui/input";
import type { Invoice, Party } from "./books";
import { labelClass } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { addressStates, type ShipmentAddress, type ShipmentAddresses } from "./ewayAddress";
import { addressDraft } from "./movementDraft";

const types = {
  regular: "Regular",
  ship: "Bill To / Ship To",
  dispatch: "Bill From / Dispatch From",
  both: "Combination",
} as const;

function movementType(dispatch: boolean, ship: boolean) {
  return dispatch ? (ship ? "both" : "dispatch") : ship ? "ship" : "regular";
}

const descriptions = {
  regular: "Use the addresses on the IRN",
  ship: "Deliver to a different address",
  dispatch: "Collect from another location",
  both: "Change both ends of the route",
};

export function fullAddress(a: ShipmentAddress) {
  const state = addressStates.find((s) => s.code === a.state)?.name;
  return [a.name, a.address1, a.address2, a.location, state, a.pin].filter(Boolean).join(", ");
}

export function MovementSummary({
  addresses,
  invoice,
}: {
  addresses: ShipmentAddresses;
  invoice: Invoice;
}) {
  const { dispatchFrom, shipTo, shipToOnIrn } = addresses;
  function stop(address: ShipmentAddress | undefined, fallback?: string) {
    if (!address)
      return (
        <>
          {fallback || "As registered on IRN"}
          {fallback && <small className="block">From invoice · Verify against IRN</small>}
        </>
      );
    return (
      <>
        <span>{[address.name, address.address1, address.address2].filter(Boolean).join(", ")}</span>
        <span className="block">
          {address.location} · {address.state}{" "}
          {addressStates.find((s) => s.code === address.state)?.name} · PIN {address.pin}
        </span>
      </>
    );
  }
  return (
    <div className="ew-route-summary">
      <strong>{types[movementType(!!dispatchFrom, !!shipTo || !!shipToOnIrn)]}</strong>
      <p>
        <Warehouse size={14} aria-hidden="true" />
        <span>
          <strong className="block">Dispatch from</strong>
          {stop(dispatchFrom, invoice.company.address)}
        </span>
      </p>
      <p>
        <MapPin size={14} aria-hidden="true" />
        <span>
          <strong className="block">Ship to</strong>
          {stop(shipTo, shipToOnIrn ? invoice.shipTo : invoice.party.address)}
        </span>
      </p>
    </div>
  );
}

function AddressEditor({
  prefix,
  initial,
  contacts,
}: {
  prefix: "dispatchFrom" | "shipTo";
  initial: ShipmentAddress;
  contacts: readonly Party[];
}) {
  const [values, setValues] = useState(initial);
  const [query, search] = useState("");
  const [choose, show] = useState(false);
  const picker = useRef<HTMLButtonElement>(null);
  const [imported, setImported] = useState(false);
  const dispatch = prefix === "dispatchFrom";
  const label = dispatch ? "Dispatch from" : "Ship to";
  const term = query.toLowerCase().trim();
  const matches = choose
    ? contacts.filter(
        (c) => c.address.trim() && (c.name + " " + c.address).toLowerCase().includes(term),
      )
    : [];
  function field(key: keyof ShipmentAddress, title: string, wide = false) {
    const pin = key === "pin";
    return (
      <label className={labelClass + (wide ? " ew-wide" : "")}>
        {title}
        <Input
          nativeInput
          name={prefix + "." + key}
          value={values[key] ?? ""}
          required={key !== "address2"}
          minLength={dispatch && key === "address1" ? 1 : 3}
          maxLength={pin ? 6 : 100}
          aria-label={label + " " + title}
          {...(pin && {
            inputMode: "numeric" as const,
            pattern: "[1-9][0-9]{5}",
            title: "Enter six digits.",
          })}
          onChange={(e) => setValues({ ...values, [key]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <>
      <div className="ew-between">
        <h3>
          {dispatch ? <Warehouse size={16} /> : <MapPin size={16} />}
          {label}
        </h3>
        <button
          ref={picker}
          className="ac-link"
          type="button"
          aria-label={(choose ? "Close contacts for " : "Use saved address for ") + label}
          aria-expanded={choose}
          onClick={() => {
            show(!choose);
            search("");
          }}
        >
          {choose ? "Close contacts" : "Use saved address"}
        </button>
      </div>
      {choose && (
        <div className="ew-matches ew-address-matches">
          <small>
            {dispatch ? "Copy name and address" : "Copy address only"} · {matches.length} matches
          </small>
          <Input
            nativeInput
            type="search"
            aria-label={label + " contact"}
            value={query}
            placeholder="Find a contact or address"
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
          {!matches.length && <p className="p-2">No matching address</p>}
          {matches.slice(0, 6).map((c) => (
            <button
              key={c.id}
              type="button"
              className="ew-between"
              onClick={() => {
                setValues({ ...addressDraft(c.address), ...(dispatch && { name: c.name }) });
                setImported(true);
                show(false);
                picker.current?.focus();
              }}
            >
              <strong>{c.name}</strong>
              <span>{c.address}</span>
            </button>
          ))}
          {matches.length > 6 && <small>Showing the first 6. Search to narrow the list.</small>}
        </div>
      )}
      {imported && (!values.location || !values.state || !values.pin) && (
        <p role="status">
          Check the copied address and fill in the missing locality, state or PIN.
        </p>
      )}
      <div className="ew-address-grid">
        {dispatch && field("name", "Dispatch name", true)}
        {field("address1", "Address line 1", true)}
        {field("address2", "Address line 2 (optional)", true)}
        {field("location", "City / locality")}
        <label className={labelClass}>
          State / UT
          <ControlSelect
            required
            name={prefix + ".state"}
            aria-label={label + " state"}
            value={values.state}
            onChange={(e) => setValues({ ...values, state: e.target.value })}
            className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2"
          >
            <option value="">Select state</option>
            {addressStates.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} · {s.name}
              </option>
            ))}
          </ControlSelect>
        </label>
        {field("pin", "PIN code")}
      </div>
      {Object.values(values).some((v) => v && v.length > 100) && (
        <p className="portal-warnings">
          Shorten long fields to 100 characters. Use line 2 if needed.
        </p>
      )}
    </>
  );
}

export function EwayMovement({
  invoice,
  contacts,
  initial,
}: {
  invoice: Invoice;
  contacts: readonly Party[];
  initial: ShipmentAddresses | undefined;
}) {
  const separate =
    !!invoice.shipTo?.trim() && invoice.shipTo.trim() !== invoice.party.address.trim();
  const [type, setType] = useState(() =>
    movementType(!!initial?.dispatchFrom, separate || !!initial?.shipTo),
  );
  const [onIrn, setOnIrn] = useState(!!initial?.shipToOnIrn);
  const hint = useId();
  const dispatch = type === "dispatch" || type === "both";
  const ship = type === "ship" || type === "both";
  return (
    <section className="ew-section">
      <h3>Transaction type</h3>
      <input type="hidden" name="movement" value={type} />
      <div
        className="ew-types"
        role="group"
        aria-label="Transaction type"
        aria-describedby={separate ? hint : undefined}
      >
        {(Object.keys(types) as (keyof typeof types)[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === type}
            disabled={separate && (key === "regular" || key === "dispatch")}
            onClick={() => setType(key)}
          >
            {types[key]}
            <small>{descriptions[key]}</small>
          </button>
        ))}
      </div>
      {type !== "regular" && (
        <p id={hint}>
          {separate
            ? "This invoice has a separate Ship to address. Choose Combination to change dispatch too. "
            : ""}
          Only add addresses missing from the IRN. Billing and GST amounts stay unchanged.
        </p>
      )}
      <fieldset
        aria-label="Dispatch from"
        hidden={!dispatch}
        disabled={!dispatch}
        className="ew-address"
      >
        <AddressEditor
          prefix="dispatchFrom"
          contacts={contacts}
          initial={initial?.dispatchFrom ?? addressDraft("")}
        />
      </fieldset>
      <fieldset aria-label="Ship to" hidden={!ship} disabled={!ship} className="ew-address">
        {separate && (
          <label className="ew-check">
            <input
              type="checkbox"
              name="shipToOnIrn"
              checked={onIrn}
              onChange={(e) => setOnIrn(e.target.checked)}
            />
            The IRN already includes the invoice delivery address
          </label>
        )}
        <fieldset className="ew-address" hidden={onIrn} disabled={onIrn}>
          <AddressEditor
            prefix="shipTo"
            contacts={contacts}
            initial={initial?.shipTo ?? addressDraft(separate ? invoice.shipTo! : "")}
          />
        </fieldset>
      </fieldset>
    </section>
  );
}
