import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Modal, panel } from "./Common";
import { money, displayDate, type ScreenProps, type Command } from "./books";

export function ApprovalQueue(p: ScreenProps) {
  const [selected, select] = useState<{ id: string; revision: number }>();
  const [reason, setReason] = useState("");
  const [error, fail] = useState("");
  const [working, setWorking] = useState(false);
  const busy = p.busy || working;
  const enabled = !!p.books.company.requireIssueApproval;
  const drafts = p.books.invoices.filter((d) => d.status === "draft" && d.approval);
  const pending = drafts.filter((d) => !d.approval?.returned);
  const current = pending.find(
    (d) => d.id === selected?.id && d.approval?.revision === selected?.revision,
  );
  async function save(command: Command) {
    if (busy) return;
    setWorking(true);
    fail("");
    try {
      await p.save(command);
      select(undefined);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setWorking(false);
    }
  }
  if (p.member?.role === "viewer" || (p.member && !enabled && !drafts.length)) return null;
  return (
    <section className={panel + " p-4 grid gap-3 justify-items-start text-sm"}>
      <h2>Invoice and bill approvals · {pending.length} pending</h2>
      <p>
        {enabled
          ? "Each staff draft save sends the latest revision to the owner. Only the owner can issue invoices and bills."
          : "Accountants can issue invoices and bills directly. Clerks can only save drafts."}
      </p>
      {!p.member && (
        <Button
          disabled={busy}
          variant="outline"
          onClick={() => save({ type: "setIssueApproval", enabled: !enabled })}
        >
          {enabled ? "Allow accountants to issue directly" : "Require owner approval"}
        </Button>
      )}
      {error && !selected && (
        <p role="alert" className="text-loss">
          {error}
        </p>
      )}
      {drafts.map((d) => (
        <div key={d.id} className="ac-row w-full border-t border-border pt-3">
          <div>
            <strong>
              {d.kind === "sale" ? "Invoice" : "Bill"} · {d.party.name} · {money(d.total)}
            </strong>
            <p>
              {displayDate(d.date)} · {d.approval!.submittedBy} · Revision {d.approval!.revision}
            </p>
            {d.approval!.returned && <p>Returned · {d.approval!.returned}</p>}
          </div>
          <Button
            variant="outline"
            onClick={() => p.go({ page: "compose", id: d.id, kind: d.kind })}
          >
            Open draft
          </Button>
          {!p.member && !d.approval!.returned && (
            <Button
              disabled={busy}
              onClick={() => {
                setReason("");
                fail("");
                select({ id: d.id, revision: d.approval!.revision });
              }}
            >
              Review
            </Button>
          )}
        </div>
      ))}
      {selected && !p.member && (
        <Modal
          title={"Review draft · revision " + selected.revision}
          close={() => select(undefined)}
        >
          {current ? (
            <div className="grid gap-3">
              <strong>
                {current.kind === "sale" ? "Sales invoice" : "Purchase bill"} · {current.party.name}{" "}
                · {current.party.taxId}
              </strong>
              <p>
                {current.party.address} · {current.reference}
              </p>
              <p>
                {displayDate(current.date)} · Due {displayDate(current.dueDate)} · {current.taxMode}{" "}
                · {current.placeOfSupply}
              </p>
              <p>
                {current.shipTo} {current.notes}
              </p>
              {current.items.map((line, n) => (
                <p key={current.id + ":" + String(n + 1)}>
                  {line.description} · {line.hsn} · {line.quantity} {line.unit} × {money(line.rate)}{" "}
                  · GST {line.taxBps / 100}%
                </p>
              ))}
              <strong>
                Subtotal {money(current.subtotal)} · Tax {money(current.tax)} · Total{" "}
                {money(current.total)}
              </strong>
              <Button
                disabled={busy || !!reason.trim()}
                onClick={() =>
                  save({
                    type: "approveAndIssue",
                    id: selected.id,
                    draftRevision: selected.revision,
                  })
                }
              >
                Approve and issue
              </Button>
              <label>
                Reason for return
                <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
              </label>
              <Button
                variant="outline"
                disabled={busy || !reason.trim()}
                onClick={() =>
                  save({
                    type: "returnDraft",
                    id: selected.id,
                    draftRevision: selected.revision,
                    reason,
                  })
                }
              >
                Return for changes
              </Button>
              {error && (
                <p role="alert" className="text-loss">
                  {error}
                </p>
              )}
            </div>
          ) : (
            <p>This draft changed. Reopen it to review the latest revision.</p>
          )}
        </Modal>
      )}
    </section>
  );
}
