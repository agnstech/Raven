import { GstLookup } from "./GstLookup";
import { DateField } from "./DateField";
import { useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  emptyDetails,
  today,
  type Invoice,
  type Party,
  type Payment,
  type PaymentSuggestion,
  type ScreenProps,
  type Details,
} from "./books";
import { Modal, ErrorNote, labelClass, textBox } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { expensePaise } from "./expenseDraft";
import { formatPaise } from "./financialStatements";
import { checkGstinField, GstinField } from "./Onboarding";

export { CompanyForm, Welcome } from "./Onboarding";

type SaveProps = Pick<ScreenProps, "save" | "busy">;
export type ContactAction = {
  party?: Party;
  role?: Party["role"];
  onSaved?: (party: Party) => void;
};

function fields(data: FormData, taxId: string): Details {
  return {
    name: String(data.get("name")).trim(),
    email: String(data.get("email") ?? "").trim(),
    phone: String(data.get("phone") ?? "").trim(),
    taxId,
    address: String(data.get("address") ?? "").trim(),
  };
}
function Fields({
  defaults,
  name,
  setName,
}: {
  defaults: Details;
  name: string;
  setName: (value: string) => void;
}) {
  return (
    <div className="grid gap-4">
      <label className={labelClass}>
        Contact or business name
        <Input
          nativeInput
          size="lg"
          name="name"
          autoComplete="organization"
          placeholder="Name as it appears on invoices"
          required
          maxLength={160}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>
          Email
          <Input
            nativeInput
            size="lg"
            name="email"
            type="email"
            maxLength={254}
            defaultValue={defaults.email}
          />
        </label>
        <label className={labelClass}>
          Phone
          <Input
            nativeInput
            size="lg"
            name="phone"
            type="tel"
            maxLength={50}
            defaultValue={defaults.phone}
          />
        </label>
      </div>
      <label className={labelClass}>
        Billing address (optional)
        <textarea
          aria-label="Billing address"
          name="address"
          className={textBox}
          placeholder="Street, city, state and PIN code"
          defaultValue={defaults.address}
          maxLength={2000}
          rows={2}
        />
      </label>
    </div>
  );
}

function useSave(action: (data: FormData, form: HTMLFormElement) => Promise<void>) {
  const [error, fail] = useState("");
  return {
    error,
    submit: async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      fail("");
      const form = e.currentTarget;
      if (!form.reportValidity()) return;
      try {
        await action(new FormData(form), form);
      } catch (err) {
        fail(err instanceof Error ? err.message : "Please check your details and try again.");
      }
    },
  };
}

export function ContactDialog({
  companyId,
  action,
  save,
  busy,
  close,
}: { companyId: string; action: ContactAction; close: () => void } & SaveProps) {
  const { party, onSaved, role } = action;
  const [type, set] = useState<Party["role"]>(party?.role ?? role ?? "customer");
  const [name, setName] = useState(party?.name ?? "");
  const [taxId, setTaxId] = useState(party?.taxId ?? "");
  const gstin = checkGstinField(taxId, party?.taxId);
  const { error, submit } = useSave(async (data, form) => {
    const enteredTaxId = String(data.get("taxId") ?? "");
    const check = checkGstinField(enteredTaxId, party?.taxId);
    if (check.kind === "invalid") {
      setTaxId(enteredTaxId);
      const input = form.elements.namedItem("taxId");
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    const books = await save({
      type: "saveParty",
      party: { ...fields(data, check.taxId), role: type },
      ...(party ? { id: party.id } : {}),
    });
    const customer = party ? books.parties.find((x) => x.id === party.id) : books.parties.at(-1);
    if (customer) onSaved?.(customer);
    close();
  });
  return (
    <Modal title={party ? "Edit contact" : "New contact"} close={close} wide>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-quiet p-1">
          {(["customer", "supplier", "both"] as const).map((k) => (
            <button
              type="button"
              className="rounded-lg px-1 py-2 text-[13px] font-medium text-muted-foreground capitalize hover:text-foreground aria-pressed:bg-[#38383c] aria-pressed:text-primary aria-pressed:shadow-panel"
              aria-pressed={type === k}
              key={k}
              onClick={() => set(k)}
            >
              {k}
            </button>
          ))}
        </div>
        <Fields defaults={party ?? emptyDetails} name={name} setName={setName} />
        <GstinField
          label="GSTIN, if registered"
          placeholder="15 characters"
          value={taxId}
          onChange={setTaxId}
          check={gstin}
        />
        {gstin.kind === "standard" && (
          <GstLookup
            companyId={companyId}
            key={gstin.taxId}
            gstin={gstin.taxId}
            name={name}
            apply={setName}
          />
        )}
        <ErrorNote text={error} />
        <footer className="flex justify-end gap-2">
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {party ? "Save changes" : "Add contact"}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
type PaymentDialogProps = {
  invoice: Invoice;
  close: () => void;
  suggestion?: PaymentSuggestion | undefined;
  payments?: readonly Payment[] | undefined;
} & SaveProps;

export function PaymentDialog(props: PaymentDialogProps) {
  return (
    <PaymentForm key={`${props.invoice.id}:${props.suggestion?.revision ?? "manual"}`} {...props} />
  );
}

function PaymentForm({ invoice: d, suggestion, payments, save, busy, close }: PaymentDialogProps) {
  const open = d.total - d.paid - (d.credited ?? 0);
  const sale = d.kind === "sale";
  const [value, setValue] = useState(() => formatPaise(suggestion?.amount ?? open, "csv"));
  const [date, setDate] = useState(() => suggestion?.date ?? today());
  const [dateValid, setDateValid] = useState(true);
  const [method, setMethod] = useState<Payment["method"]>(suggestion?.method ?? "bank");
  const amount = expensePaise(value);
  const amountValid = Number.isFinite(amount) && amount <= open;
  const duplicate =
    dateValid &&
    payments?.find(
      (payment) =>
        !payment.reversed &&
        payment.invoiceId === d.id &&
        payment.date === date &&
        payment.amount === amount &&
        payment.method === method,
    );
  const { error, submit } = useSave(async (data) => {
    if (busy) return;
    if (!amountValid || !dateValid) return;
    if (duplicate && !data.has("acknowledgeDuplicate"))
      throw new Error("Acknowledge the possible duplicate before confirming.");
    await save({
      type: "pay",
      payment: {
        amount,
        invoiceId: d.id,
        date: String(data.get("date")),
        method,
        reference: String(data.get("reference")),
      },
    });
    close();
  });
  return (
    <Modal title={sale ? "Record receipt" : "Record payment"} close={close}>
      <form onSubmit={submit} className="grid gap-4">
        <div className="rounded-xl bg-quiet p-4">
          <div className="mb-1 break-words font-semibold">{d.party.name}</div>
          <p className="text-[13px] text-muted-foreground">
            {d.number} · {formatPaise(open)} outstanding
          </p>
        </div>
        <label className={labelClass}>
          {sale ? "Amount received (₹)" : "Amount paid (₹)"}
          <Input
            nativeInput
            size="lg"
            inputMode="decimal"
            required
            aria-invalid={!!value && !amountValid}
            value={value}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        {value && !amountValid && (
          <p role="alert" className="text-sm text-destructive">
            {amount > open
              ? "Amount exceeds the outstanding balance of " + formatPaise(open) + "."
              : "Enter a positive amount with up to two decimal places."}
          </p>
        )}
        {amount !== open && (
          <button
            type="button"
            className="justify-self-start text-sm underline"
            disabled={busy}
            onClick={() => setValue(formatPaise(open, "csv"))}
          >
            Use full balance · {formatPaise(open)}
          </button>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Payment date
            <DateField
              nativeInput
              required
              type="date"
              min={d.date}
              max={today()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              onValidityChange={setDateValid}
              name="date"
              size="lg"
            />
          </label>
          <label className={labelClass}>
            Method
            <ControlSelect
              name="method"
              className={textBox}
              value={method}
              onChange={(e) => setMethod(e.target.value === "cash" ? "cash" : "bank")}
            >
              <option value="bank">Bank / UPI</option>
              <option value="cash">Cash</option>
            </ControlSelect>
          </label>
        </div>
        <label className={labelClass}>
          Reference, if available
          <Input
            nativeInput
            maxLength={200}
            size="lg"
            name="reference"
            placeholder="Transaction ID or note"
          />
        </label>
        <p className="text-xs leading-5 text-muted-foreground">
          Record only a completed payment. This posts to the ledger immediately.{" "}
          {amountValid ? "Remaining balance " + formatPaise(open - amount) + "." : ""}
        </p>
        {duplicate && (
          <div key={duplicate.id} className="grid gap-2 rounded-xl bg-quiet p-3 text-[13px]">
            <p role="status">
              <strong>Possible duplicate.</strong> This document already has a posted{" "}
              {sale ? "receipt" : "payment"} with the same date, amount and method.
            </p>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="acknowledgeDuplicate" required />
              Record this {sale ? "receipt" : "payment"} anyway
            </label>
          </div>
        )}
        <ErrorNote text={error} />
        <footer className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={busy || !amountValid || !dateValid} type="submit">
            {sale ? "Confirm receipt" : "Confirm payment"}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
