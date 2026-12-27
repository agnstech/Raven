import { useState } from "react";
import { Repeat2 } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Modal } from "./Common";
import { DateField } from "./DateField";
import { displayDate, money, today, type Invoice, type ScreenProps } from "./books.ts";
import { nextMonthlyDate } from "./recurring.ts";
import "./recurringSales.css";

type Props = { p: ScreenProps; source?: Invoice | undefined };

export function RecurringSales({ p, source }: Props) {
  const [open, setOpen] = useState(false);
  if (p.member && p.member.role !== "accountant") return null;
  if (source?.recurringSourceId) {
    const original = p.books.invoices.find((x) => x.id === source.recurringSourceId);
    return original ? (
      <button
        className="bl-link"
        type="button"
        onClick={() => p.go({ page: "invoice", id: original.id })}
      >
        Repeated from {original.number}
      </button>
    ) : null;
  }
  const pending = source
    ? 0
    : p.books.invoices.filter((x) => x.recurringSourceId && x.status === "draft").length;
  return (
    <>
      <Button size={source ? "sm" : "lg"} variant="outline" onClick={() => setOpen(true)}>
        <Repeat2 aria-hidden="true" />
        {!source
          ? pending
            ? "Recurring · " + pending + " to review"
            : "Recurring"
          : source.recurring
            ? "Manage monthly drafts"
            : "Repeat monthly"}
      </Button>
      {source?.recurring && <p>Next draft {displayDate(source.recurring.nextDate)}</p>}
      {open && <Manager p={p} source={source} close={() => setOpen(false)} />}
    </>
  );
}

function Manager({ p, source, close }: Props & { close: () => void }) {
  const day = today();
  const last = source?.lastRecurringDate ?? source?.date ?? "";
  const [first, setFirst] = useState(() => {
    if (!source) return "";
    const previous = new Date(day);
    previous.setUTCDate(0);
    const upcoming = nextMonthlyDate(source.date, previous.toISOString().slice(0, 10));
    return upcoming > last && upcoming >= day ? upcoming : nextMonthlyDate(source.date, day);
  });
  const [valid, setValid] = useState(true);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState("");
  const [pending, setPending] = useState(false);
  const busy = pending || p.busy;
  const invoices = p.books.invoices;
  const schedules = source
    ? source.recurring
      ? [source]
      : []
    : invoices
        .filter((x) => x.recurring)
        .sort((a, b) => a.recurring!.nextDate.localeCompare(b.recurring!.nextDate));
  const drafts = invoices.filter(
    (x) =>
      x.status === "draft" && x.recurringSourceId && (!source || x.recurringSourceId === source.id),
  );
  const ready = !!source && valid && first > last && !!nextMonthlyDate(first);
  async function save(command: Parameters<ScreenProps["save"]>[0]) {
    setPending(true);
    setError("");
    try {
      await p.save(command);
      setStopping("");
      if (command.type === "cancelRecurring" && source) close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update monthly drafts.");
    } finally {
      setPending(false);
    }
  }
  function view(id: string) {
    close();
    p.go({ page: "invoice", id });
  }
  return (
    <Modal
      wide
      title={source && !source.recurring ? "Repeat monthly" : "Monthly invoice drafts"}
      close={close}
    >
      <div className="rs-manager">
        <p>
          Raven creates due drafts while the books are open. If several months are due, create older
          drafts here first. Review and issue each invoice yourself.
        </p>
        {source && !source.recurring && (
          <>
            <div className="rs-row">
              <div>
                <strong>
                  {source.number} · {source.party.name}
                </strong>
                <p>
                  Copy the customer and {source.items.length} line{" "}
                  {source.items.length === 1 ? "item" : "items"}, including quantities and rates.
                  Keep the payment terms. Payments and references stay on the original.
                </p>
              </div>
              <strong>{money(source.total)}</strong>
            </div>
            <label>
              First draft date
              <DateField
                required
                value={first}
                onChange={(e) => setFirst(e.target.value)}
                onValidityChange={setValid}
              />
            </label>
            <p>
              {ready ? (
                <>
                  Then {displayDate(nextMonthlyDate(first))} and monthly after that.{" "}
                  {first <= day && "This schedule starts with a draft due now."}
                </>
              ) : (
                "Choose a date after " + displayDate(last) + "."
              )}
            </p>
            <div className="rs-actions">
              <Button variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button
                disabled={!ready || busy}
                onClick={() => save({ type: "setRecurring", id: source.id, firstDate: first })}
              >
                Schedule drafts
              </Button>
            </div>
          </>
        )}
        {!source && !schedules.length && (
          <p>
            No active schedules. Open an issued sales invoice and choose{" "}
            <strong>Repeat monthly</strong> to start.
          </p>
        )}
        {!!schedules.length && (
          <section>
            <h3>Scheduled invoices</h3>
            {schedules.map((x) => {
              const { nextDate } = x.recurring!;
              const due = nextDate <= day;
              return (
                <div key={x.id} className="rs-row">
                  <div>
                    {source ? (
                      <strong>{x.number}</strong>
                    ) : (
                      <button type="button" onClick={() => view(x.id)}>
                        {x.number}
                      </button>
                    )}{" "}
                    · {x.party.name}
                    <p>
                      {due ? "Draft due" : "Next draft"} {displayDate(nextDate)} · {money(x.total)}
                    </p>
                    {stopping === x.id && (
                      <p>Stop future drafts? Existing drafts will stay available.</p>
                    )}
                  </div>
                  <div className="rs-actions">
                    {stopping === x.id ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setStopping("")}
                        >
                          Keep
                        </Button>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => save({ type: "cancelRecurring", id: x.id, nextDate })}
                        >
                          Stop schedule
                        </Button>
                      </>
                    ) : (
                      <>
                        {due && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => save({ type: "generateRecurring", id: x.id, nextDate })}
                          >
                            Create draft
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setStopping(x.id)}
                        >
                          Stop
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        )}
        {error && <p role="alert">{error}</p>}
        {!!drafts.length && (
          <section>
            <h3>Ready for review ({drafts.length})</h3>
            {drafts.map((x) => (
              <div className="rs-row" key={x.id}>
                <div>
                  {x.party.name} · {money(x.total)}
                  <p>
                    {displayDate(x.date)} · From{" "}
                    {invoices.find((i) => i.id === x.recurringSourceId)?.number}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => view(x.id)}>
                  Review draft
                </Button>
              </div>
            ))}
          </section>
        )}
      </div>
    </Modal>
  );
}
