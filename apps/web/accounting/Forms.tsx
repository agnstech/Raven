import { ProviderSetup } from "./ProviderSetup";
import { useState, type FormEvent } from "react";
import { ShieldCheck, Download, Palette, ArrowUpRight } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  emptyDetails,
  money,
  today,
  type Invoice,
  type Party,
  type ScreenProps,
  type Details,
} from "./books";
import { ProtectedBackup } from "./ProtectedBackup";
import { AccessPanel } from "./AccessPanel";
import { Modal, ErrorNote, heading, labelClass, panel, textBox } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { CompanyForm } from "./Onboarding";

export { CompanyForm, Welcome } from "./Onboarding";

type SaveProps = Pick<ScreenProps, "save" | "busy">;
export type ContactAction = {
  party?: Party;
  role?: Party["role"];
  onSaved?: (party: Party) => void;
};

function fields(data: FormData): Details {
  return {
    name: String(data.get("name")).trim(),
    email: String(data.get("email") ?? "").trim(),
    phone: String(data.get("phone") ?? "").trim(),
    taxId: String(data.get("taxId") ?? "")
      .trim()
      .toUpperCase(),
    address: String(data.get("address") ?? "").trim(),
  };
}
function Fields({ defaults }: { defaults: Details }) {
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
          defaultValue={defaults.name}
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
        Billing address
        <textarea
          name="address"
          className={textBox}
          placeholder="Street, city, state and PIN code"
          defaultValue={defaults.address}
          maxLength={2000}
          rows={2}
        />
      </label>
      <label className={labelClass}>
        GSTIN, if registered
        <Input
          nativeInput
          name="taxId"
          size="lg"
          pattern="[a-zA-Z0-9]{15}"
          maxLength={15}
          placeholder="15 characters"
          defaultValue={defaults.taxId}
        />
      </label>
    </div>
  );
}

function useSave(action: (data: FormData) => Promise<void>) {
  const [error, fail] = useState("");
  return {
    error,
    submit: async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      fail("");
      const form = e.currentTarget;
      if (!form.reportValidity()) return;
      try {
        await action(new FormData(form));
      } catch (err) {
        fail(err instanceof Error ? err.message : "Please check your details and try again.");
      }
    },
  };
}

export function ContactDialog({
  action,
  save,
  busy,
  close,
}: { action: ContactAction; close: () => void } & SaveProps) {
  const { party, onSaved, role } = action;
  const [type, set] = useState<Party["role"]>(party?.role ?? role ?? "customer");
  const { error, submit } = useSave(async (data) => {
    const books = await save({
      type: "saveParty",
      party: { ...fields(data), role: type },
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
        <Fields defaults={party ?? emptyDetails} />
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
export function PaymentDialog({
  invoice: d,
  save,
  busy,
  close,
}: { invoice: Invoice; close: () => void } & SaveProps) {
  const open = d.total - d.paid - (d.credited ?? 0),
    sale = d.kind === "sale";
  const [value, set] = useState((open / 100).toFixed(2));
  const amount = Math.round(Number(value) * 100);
  const { error, submit } = useSave(async (data) => {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value) || amount <= 0 || amount > open)
      throw new Error("Enter a valid amount up to " + money(open));
    await save({
      type: "pay",
      payment: {
        amount,
        invoiceId: d.id,
        date: String(data.get("date")),
        method: data.get("method") === "cash" ? "cash" : "bank",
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
            {d.number} · {money(open)} outstanding
          </p>
        </div>
        <label className={labelClass}>
          {sale ? "Amount received (₹)" : "Amount paid (₹)"}
          <Input
            nativeInput
            size="lg"
            inputMode="decimal"
            required
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Payment date
            <Input
              nativeInput
              required
              type="date"
              min={d.date}
              max={today()}
              defaultValue={today()}
              name="date"
              size="lg"
            />
          </label>
          <label className={labelClass}>
            Method
            <ControlSelect name="method" className={textBox}>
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
          {amount > 0 && amount <= open ? "Remaining balance " + money(open - amount) + "." : ""}
        </p>
        <ErrorNote text={error} />
        <footer className="flex justify-end gap-2">
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={busy} type="submit">
            {sale ? "Confirm receipt" : "Confirm payment"}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}

export function Settings(p: ScreenProps) {
  const [saved, set] = useState(false);
  const current = p.route.page === "settings" ? (p.route.section ?? "company") : "company";
  return (
    <section className="mx-auto max-w-5xl">
      <h1 className={heading}>Company settings</h1>
      <nav className="rv-tabs" aria-label="Settings categories">
        {(
          [
            ["company", "Company"],
            ["protection", "Access & backups"],
            ["providers", "AI providers & MCP"],
          ] as const
        ).map(([section, label]) => (
          <button
            key={section}
            aria-current={section === current ? "page" : undefined}
            onClick={() => p.go({ page: "settings", section })}
          >
            {label}
          </button>
        ))}
      </nav>
      <div hidden={current !== "company"}>
        <div className="grid items-start gap-5 @3xl:grid-cols-[1.3fr_1fr]">
          <div className={panel + " p-5"}>
            <h2 className="mb-5 font-semibold">Business details</h2>
            <CompanyForm
              company={p.books.company}
              busy={p.busy}
              save={p.save}
              done={() => {
                set(true);
                setTimeout(() => set(false), 2500);
              }}
            />
            {saved && (
              <p role="status" className="text-sm text-gain">
                Changes saved
              </p>
            )}
          </div>
          <div className="grid gap-4">
            <button
              className={panel + " flex items-center gap-3 p-5 text-left hover:border-primary"}
              onClick={() => p.go({ page: "template" })}
            >
              <Palette className="text-primary" size={20} />
              <span className="flex-1">
                <b>Invoice style</b>
                <span className="mt-1 block text-xs text-muted-foreground">
                  Match a reference, add a logo or set up UPI
                </span>
              </span>
              <ArrowUpRight size={16} />
            </button>
            <button
              className={panel + " flex gap-3 items-center p-5 text-left hover:border-primary"}
              onClick={() => p.go({ page: "import" })}
            >
              <Download size={20} />
              <span className="flex-1">
                <b>Import contacts</b>
                <span className="mt-1 block text-xs text-muted-foreground">
                  Review a customer or supplier CSV before importing
                </span>
              </span>
              <ArrowUpRight size={16} />
            </button>
          </div>
        </div>
      </div>
      {current !== "company" && (
        <div className="grid items-start gap-5 @3xl:grid-cols-[1.2fr_1fr]">
          {current === "providers" ? (
            <ProviderSetup />
          ) : (
            <div className={panel + " p-5"}>
              <h2 className="flex items-center gap-2 font-semibold">
                <ShieldCheck size={18} className="text-gain" />
                Local backups
              </h2>
              <p className="my-3 text-[13px] leading-5 text-muted-foreground">
                Raven backs up all companies daily while running. Keep an additional copy on a
                separate, protected drive. The database is unencrypted.
              </p>
              <a
                className="inline-flex items-center gap-2 font-medium text-primary hover:underline"
                href="/api/backup"
                download
              >
                <Download size={15} />
                Download all books
              </a>
              <div className="mt-3">
                <ProtectedBackup />
              </div>
            </div>
          )}
          <AccessPanel
            key={current}
            connections={current === "providers"}
            id={p.books.company.id}
          />
        </div>
      )}
    </section>
  );
}
