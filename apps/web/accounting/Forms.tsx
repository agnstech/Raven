import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  ChevronDown,
  ShieldCheck,
  LockKeyhole,
  Download,
  Palette,
  ArrowUpRight,
} from "lucide-react";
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
  type Company,
} from "./books";
import { Brand, Copy, Modal, ErrorNote, heading, labelClass, panel, textBox } from "./Common";
import { Hills } from "./Hills";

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
function Fields({
  defaults = emptyDetails,
  isCompany = false,
}: {
  defaults?: Details;
  isCompany?: boolean;
}) {
  return (
    <div className="grid gap-4">
      <label className={labelClass}>
        {isCompany ? "Company name" : "Contact or business name"}
        <Input
          nativeInput
          size="lg"
          name="name"
          autoComplete="organization"
          placeholder={isCompany ? "Your business name" : "Name as it appears on invoices"}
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
              className="rounded-lg px-1 py-2 text-[13px] font-medium text-muted-foreground capitalize hover:text-foreground aria-pressed:bg-white aria-pressed:text-primary aria-pressed:shadow-panel"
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
  const open = d.total - d.paid,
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
            <select name="method" className={textBox}>
              <option value="bank">Bank / UPI</option>
              <option value="cash">Cash</option>
            </select>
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

export function CompanyForm({
  save,
  busy,
  company,
  done,
}: { company?: Company; done: () => void } & SaveProps) {
  const { submit, error } = useSave(async (data) => {
    await save({
      type: company ? "updateCompany" : "createCompany",
      details: fields(data),
      prefix: String(data.get("prefix")).trim(),
    });
    done();
  });
  return (
    <form onSubmit={submit} className="grid gap-4">
      <Fields isCompany defaults={company ?? emptyDetails} />
      <label className={labelClass}>
        Invoice prefix
        <Input
          nativeInput
          required
          name="prefix"
          size="lg"
          pattern="[A-Za-z0-9\/\-]+"
          defaultValue={company?.prefix ?? "INV"}
          maxLength={10}
        />
      </label>
      <ErrorNote text={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={busy} size="lg">
          {company ? "Save changes" : "Create company"}
        </Button>
      </div>
    </form>
  );
}

export function Welcome({ save, busy }: SaveProps) {
  const { error, submit } = useSave(async (data) => {
    await save({ type: "createCompany", details: fields(data), prefix: "INV" });
  });
  return (
    <main className="grid min-h-dvh bg-white lg:grid-cols-2">
      <section className="mx-auto flex w-full max-w-[640px] flex-col justify-between gap-8 px-6 py-8 sm:px-14 sm:py-12">
        <Brand />
        <div className="mx-auto w-full max-w-[410px] py-4">
          <div className="relative mb-8 h-40 overflow-hidden rounded-2xl lg:hidden">
            <Hills />
          </div>
          <h1 className="text-[clamp(30px,3vw,40px)] leading-[1.15] font-semibold tracking-[-.057em]">
            Create your company
          </h1>
          <p className="mt-3 mb-8 text-[15px] leading-6 text-muted-foreground">
            Each company gets its own books, contacts and invoices. You can add more companies
            anytime.
          </p>
          <form onSubmit={submit} className="grid gap-5">
            <label className={labelClass}>
              Business name
              <Input
                nativeInput
                size="lg"
                required
                name="name"
                autoComplete="organization"
                maxLength={160}
                placeholder="Name as shown on invoices"
              />
            </label>
            <details className="group">
              <summary className="flex list-none items-center gap-2 text-[13px] font-medium text-primary">
                <ChevronDown size={15} className="group-open:rotate-180" />
                Add GSTIN and address <span className="text-muted-foreground">· Optional</span>
              </summary>
              <div className="mt-4 grid gap-3">
                <label className={labelClass}>
                  GSTIN
                  <Input
                    nativeInput
                    name="taxId"
                    placeholder="15 characters"
                    maxLength={15}
                    pattern="[a-zA-Z0-9]{15}"
                  />
                </label>
                <label className={labelClass}>
                  Billing address
                  <textarea name="address" maxLength={2000} className={textBox} rows={2} />
                </label>
              </div>
            </details>
            <ErrorNote text={error} />
            <Button type="submit" disabled={busy} size="xl">
              {busy ? "Creating…" : "Create company"} <ArrowRight />
            </Button>
          </form>
          <div className="mt-4 text-center text-xs text-muted-foreground">
            India · Indian rupee (₹) · April–March
          </div>
        </div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <LockKeyhole size={14} />
          Books and daily backups stay on this PC
        </p>
      </section>
      <div className="relative m-4 ml-0 hidden min-h-[620px] overflow-hidden rounded-[26px] bg-[#b5aff8] lg:block">
        <Hills />
      </div>
    </main>
  );
}
export function Settings(p: ScreenProps) {
  const [saved, set] = useState(false);
  return (
    <section className="mx-auto max-w-5xl">
      <h1 className={heading}>Company settings</h1>
      <div className="mt-6 grid items-start gap-5 @3xl:grid-cols-[1.3fr_1fr]">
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
              <b>Invoice design</b>
              <span className="mt-1 block text-xs text-muted-foreground">
                Logo, colours, terms and UPI QR
              </span>
            </span>
            <ArrowUpRight size={16} />
          </button>
          <div className={panel + " p-5"}>
            <h2 className="flex items-center gap-2 font-semibold">
              <ShieldCheck size={18} className="text-gain" />
              Local backups
            </h2>
            <p className="my-3 text-[13px] leading-5 text-muted-foreground">
              Aara backs up all companies daily while running. Keep an additional copy on a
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
          </div>
          <div className={panel + " p-5"}>
            <h2 className="font-semibold">Connect an assistant</h2>
            <p className="my-3 text-[13px] leading-5 text-muted-foreground">
              Use this company ID with the read-only Aara MCP adapter. A connected AI provider may
              see financial totals. Connect only a service you trust.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="break-all text-xs">{p.books.company.id}</code>
              <Copy value={p.books.company.id} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
