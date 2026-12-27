import { DateField } from "./DateField";
import { useId, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { displayDate, today, type ScreenProps } from "./books.ts";
import { createDraftStore } from "./draftStore";
import { allocationPlan, validateAllocation, type AllocationCommand } from "./allocation.ts";
import { formatPaise, outstanding } from "./financialStatements.ts";
import { decimal, rateText } from "./inventory.ts";
import "./accounts.css";
import "./allocation.css";

type Target = Pick<AllocationCommand, "kind" | "partyId">;
type Draft = Target &
  Pick<AllocationCommand, "method" | "date" | "reference"> & {
    value: string;
    manual: Record<string, string> | null;
  };
const drafts = createDraftStore<Draft>();

function blank(target: Target): Draft {
  return { ...target, method: "bank", date: today(), reference: "", value: "", manual: null };
}

function allocationError(books: ScreenProps["books"], command: AllocationCommand, asOf: string) {
  try {
    validateAllocation(books, command, asOf);
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "Check the allocation.";
  }
}

export function PaymentAllocation(p: ScreenProps) {
  return <Editor key={p.books.company.id} {...p} />;
}

function Editor(p: ScreenProps) {
  const { books, busy } = p;
  const companyId = books.company.id;
  const initial = p.route.page === "allocate" ? p.route : undefined;
  const contact = books.parties.find((party) => party.id === initial?.partyId);
  const target: Target = {
    kind: initial?.kind ?? (contact?.role === "supplier" ? "purchase" : "sale"),
    partyId: contact?.id ?? "",
  };
  const [form, setForm] = useState(() => drafts.get(companyId) ?? blank(target));
  const { kind, partyId, method, date, reference, value, manual } = form;
  const descriptionId = useId();
  const [pending, setPending] = useState<Target | "back" | undefined>(() =>
    (contact && contact.id !== partyId) || (initial?.kind && initial.kind !== kind)
      ? target
      : undefined,
  );
  const [review, setReview] = useState(false);
  const [failure, setFailure] = useState("");
  const [dateValid, setDateValid] = useState(true);
  const asOf = today();
  const sale = kind === "sale";
  const name = sale ? "receipt" : "payment";
  const documents = sale ? "invoices" : "bills";
  const party = books.parties.find((item) => item.id === partyId);
  const openParties = new Set(
    books.invoices
      .filter((d) => d.company.id === books.company.id && d.kind === kind && outstanding(d) > 0)
      .map((d) => d.partyId),
  );
  const parties = books.parties
    .filter((item) => openParties.has(item.id) || item.id === partyId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const amount = decimal(value.trim());
  const plan = allocationPlan(books, { partyId, kind, date, amount });
  const fields =
    manual ??
    Object.fromEntries(plan.map((row) => [row.invoice.id, row.amount ? rateText(row.amount) : ""]));
  const rows = plan.map((row) => {
    const text = fields[row.invoice.id] ?? "";
    const applied = text.trim() ? decimal(text.trim()) : 0;
    const valid =
      Number.isSafeInteger(applied) && applied <= row.balance && (row.eligible || !applied);
    return { ...row, text, applied, valid };
  });
  const selected = rows.filter((row) => row.applied !== 0);
  const command: AllocationCommand = {
    type: "allocatePayment",
    partyId,
    kind,
    date,
    method,
    reference: reference.trim(),
    amount,
    allocations: selected.map(({ invoice, applied }) => ({
      invoiceId: invoice.id,
      amount: applied,
    })),
  };
  const available = rows.reduce((sum, row) => (row.eligible ? sum + BigInt(row.balance) : sum), 0n);
  const invalidDate =
    !dateValid || !date || date > asOf || date <= (books.company.lockedThrough ?? "");
  const error = !dateValid
    ? "Enter a valid payment date on or before today."
    : !invalidDate && Number.isSafeInteger(amount) && amount > available
      ? "The amount exceeds the outstanding balance available on this date."
      : allocationError(books, command, asOf);
  const used = selected.every((row) => Number.isSafeInteger(row.applied))
    ? selected.reduce((sum, row) => sum + BigInt(row.applied), 0n)
    : null;
  const remainder = used !== null && Number.isSafeInteger(amount) ? BigInt(amount) - used : null;
  const duplicate =
    review &&
    command.reference &&
    books.payments.some(
      (payment) =>
        !payment.reversed &&
        payment.partyId === partyId &&
        payment.method === method &&
        payment.reference.toLowerCase() === command.reference.toLowerCase(),
    );

  function update(change: Partial<Draft>) {
    const next = { ...form, ...change };
    setForm(next);
    if (next.value || next.reference || next.manual || next.method !== "bank" || next.date !== asOf)
      drafts.set(companyId, next);
    else drafts.delete(companyId);
  }
  function discard(next: Target | "back") {
    drafts.delete(companyId);
    setPending(undefined);
    if (next === "back") p.go({ page: "payments" });
    else setForm(blank(next));
  }
  function leave(next: Target | "back") {
    if (busy) return;
    if (drafts.has(companyId)) setPending(next);
    else discard(next);
  }
  function back() {
    leave("back");
  }
  function close() {
    if (busy) return;
    setReview(false);
    setFailure("");
  }
  async function confirm() {
    if (busy || error || !review) return;
    setFailure("");
    try {
      await p.save(command);
      discard("back");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Could not save the allocation.");
    }
  }

  return (
    <div className="ac al">
      <header className="ac-row">
        <div>
          <div className="ac-tools">
            <InlineButton tone="muted" onClick={back} disabled={busy}>
              <ArrowLeft size={14} /> Payments
            </InlineButton>
            {drafts.has(companyId) && <small>Unsaved · Kept in this tab</small>}
          </div>
          <h1 className="mt-2">Allocate {name}</h1>
        </div>
        <div className="ac-tabs" role="group" aria-label="Payment direction">
          {(["sale", "purchase"] as const).map((key) => (
            <button
              key={key}
              aria-pressed={kind === key}
              disabled={busy}
              onClick={() => {
                if (kind === key) return;
                leave({ kind: key, partyId: party?.role === "both" ? partyId : "" });
              }}
            >
              {key === "sale" ? "Sales receipt" : "Purchase payment"}
            </button>
          ))}
        </div>
      </header>
      <section className="al-fields" aria-label="Payment details">
        <label className="al-contact">
          {sale ? "Customer" : "Supplier"}
          <ControlSelect
            value={partyId}
            disabled={busy}
            onChange={(e) => {
              if (!partyId) update({ partyId: e.target.value });
              else leave({ kind, partyId: e.target.value });
            }}
          >
            <option value="">Choose a {sale ? "customer" : "supplier"}</option>
            {parties.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.taxId || item.phone ? " · " + (item.taxId || item.phone) : ""}
              </option>
            ))}
          </ControlSelect>
        </label>
        <label>
          {sale ? "Amount received (₹)" : "Amount paid (₹)"}
          <Input
            nativeInput
            size="lg"
            inputMode="decimal"
            placeholder="0.00"
            value={value}
            onFocus={(e) => e.currentTarget.select()}
            aria-invalid={!!value && (!Number.isSafeInteger(amount) || amount <= 0)}
            onChange={(e) => update({ value: e.target.value })}
          />
        </label>
        <label>
          Payment date
          <DateField
            nativeInput
            size="lg"
            type="date"
            required
            max={asOf}
            onValidityChange={setDateValid}
            value={date}
            onChange={(e) => update({ date: e.target.value })}
          />
        </label>
        <label>
          Method
          <ControlSelect
            value={method}
            onChange={(e) => update({ method: e.target.value === "cash" ? "cash" : "bank" })}
          >
            <option value="bank">Bank / UPI</option>
            <option value="cash">Cash</option>
          </ControlSelect>
        </label>
        <label className="al-reference">
          Reference (optional)
          <Input
            nativeInput
            size="lg"
            maxLength={200}
            placeholder={method === "bank" ? "UTR or transaction ID" : "Receipt number or note"}
            value={reference}
            onChange={(e) => update({ reference: e.target.value })}
          />
        </label>
      </section>
      {rows.length ? (
        <>
          <div className="ac-row">
            <div>
              <h2>
                Open {documents} · {rows.length}
              </h2>
              <div className="ac-tools">
                <small>{formatPaise(available)} available for this payment</small>
                {available > 0n && available <= BigInt(Number.MAX_SAFE_INTEGER) && (
                  <InlineButton
                    onClick={() => update({ value: rateText(Number(available)), manual: null })}
                  >
                    Settle all
                  </InlineButton>
                )}
              </div>
            </div>
            <div className="ac-tools">
              {manual &&
                used !== null &&
                used > 0n &&
                used <= BigInt(Number.MAX_SAFE_INTEGER) &&
                remainder !== 0n &&
                rows.every((row) => row.valid) && (
                  <InlineButton
                    disabled={busy}
                    onClick={() => update({ value: rateText(Number(used)) })}
                  >
                    Use split total {formatPaise(used)}
                  </InlineButton>
                )}
              <InlineButton tone="muted" onClick={() => update({ manual: {} })}>
                Clear split
              </InlineButton>
              <Button
                variant="outline"
                size="sm"
                disabled={!manual}
                onClick={() => update({ manual: null })}
              >
                Oldest due first
              </Button>
            </div>
          </div>
          <div
            className="ac-grid al-grid"
            role="region"
            aria-label={"Open " + documents + " allocation"}
            tabIndex={0}
          >
            <table aria-label={"Open " + documents}>
              <thead>
                <tr>
                  <th>{sale ? "Invoice" : "Bill"}</th>
                  <th className="al-date">Due date</th>
                  <th className="ac-num">Outstanding</th>
                  <th className="ac-num">Apply (₹)</th>
                  <th className="ac-num al-after">Balance after</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ invoice, balance, eligible, text, applied, valid }) => (
                  <tr key={invoice.id}>
                    <td>
                      <strong>{invoice.number}</strong>
                      {invoice.reference && <small>{invoice.reference}</small>}
                      <small className="al-narrow">Due {displayDate(invoice.dueDate)}</small>
                      {!eligible && <small>Issued {displayDate(invoice.date)}</small>}
                    </td>
                    <td className="al-date">{displayDate(invoice.dueDate)}</td>
                    <td className="ac-num">{formatPaise(balance)}</td>
                    <td className="ac-num">
                      <div className="al-apply">
                        <Input
                          nativeInput
                          inputMode="decimal"
                          placeholder="0.00"
                          aria-label={"Apply to " + invoice.number + " (₹)"}
                          value={text}
                          aria-invalid={!valid}
                          disabled={!eligible && !text}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            update({ manual: { ...fields, [invoice.id]: e.target.value } })
                          }
                        />
                        <InlineButton
                          tone="muted"
                          disabled={!eligible}
                          aria-label={"Apply full balance of " + invoice.number}
                          onClick={() =>
                            update({ manual: { ...fields, [invoice.id]: rateText(balance) } })
                          }
                        >
                          Full
                        </InlineButton>
                      </div>
                    </td>
                    <td className="ac-num al-after">
                      {valid ? formatPaise(balance - applied) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="ac-empty">
          <h2>
            {party || !parties.length
              ? "No open " + documents
              : "Choose a " + (sale ? "customer" : "supplier")}
          </h2>
          <p>
            {party || !parties.length
              ? "Only issued documents with a balance can be settled."
              : "Enter the total to apply it to the oldest dues first, then adjust any split."}
          </p>
        </div>
      )}
      <footer className="al-footer">
        <div className="ac-row">
          <div className="al-totals" aria-live="polite">
            <div>
              <small>Applied</small>
              <strong>{used === null ? "—" : formatPaise(used)}</strong>
            </div>
            <div>
              <small>
                {remainder !== null && remainder < 0n ? "Overallocated" : "Unallocated"}
              </small>
              <strong className={remainder === 0n && !error ? "text-gain" : ""}>
                {remainder === null ? "—" : formatPaise(remainder < 0n ? -remainder : remainder)}
              </strong>
            </div>
          </div>
          <div className="ac-tools">
            <Button variant="outline" onClick={back} disabled={busy}>
              Cancel
            </Button>
            <Button disabled={!!error || busy} onClick={() => setReview(true)}>
              Review {name} <ArrowRight />
            </Button>
          </div>
        </div>
        {party &&
          rows.length > 0 &&
          (error && (value || manual || invalidDate) ? (
            <p role="alert">{error}</p>
          ) : (
            <small>
              {manual ? "Manual split" : "Oldest due first"} · Edit any amount to adjust the split.
            </small>
          ))}
      </footer>
      {pending && (
        <Modal
          title={"Discard this " + name + "?"}
          role="alertdialog"
          descriptionId={descriptionId}
          close={() => setPending(undefined)}
        >
          <div className="al-review">
            <p id={descriptionId}>
              You’ll lose the unsaved {name} details and split
              {party && (
                <>
                  {" "}
                  for <bdi>{party.name}</bdi>
                </>
              )}
              .
            </p>
            <div className="ac-tools justify-end">
              <Button variant="outline" data-initial-focus onClick={() => setPending(undefined)}>
                Keep editing
              </Button>
              <Button
                variant="destructive-outline"
                disabled={busy}
                onClick={() => discard(pending)}
              >
                Discard {name}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {review && party && (
        <Modal title={"Review " + name} wide close={close}>
          <div className="al-review">
            <div>
              <strong>
                {formatPaise(amount)} {sale ? "from" : "to"} <bdi>{party.name}</bdi>
              </strong>
              <p>
                {displayDate(date)} · {method === "bank" ? "Bank / UPI" : "Cash"}
                {command.reference && " · " + command.reference}
              </p>
            </div>
            <table aria-label="Allocation summary">
              <thead>
                <tr>
                  <th>{sale ? "Invoice" : "Bill"}</th>
                  <th>Applied</th>
                  <th>Balance after</th>
                </tr>
              </thead>
              <tbody>
                {selected.map(({ invoice, applied, balance }) => (
                  <tr key={invoice.id}>
                    <td>{invoice.number}</td>
                    <td>{formatPaise(applied)}</td>
                    <td>{formatPaise(balance - applied)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Confirm only a completed {name}. All entries post together. Each can be reversed
              separately.{method === "bank" && " Undo any bank match first."}
            </p>
            {duplicate && (
              <p role="alert">
                This contact already has a payment with this reference. Check for a duplicate before
                posting.
              </p>
            )}
            {(failure || error) && <p role="alert">{failure || error}</p>}
            <div className="ac-tools justify-end">
              <Button variant="outline" data-initial-focus disabled={busy} onClick={close}>
                Edit split
              </Button>
              <Button disabled={busy || !!error} onClick={() => void confirm()}>
                <Check /> Confirm {name}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
