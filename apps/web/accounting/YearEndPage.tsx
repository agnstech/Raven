import { PortalStep } from "./PortalStep";
import { useMemo, useState, type FormEvent } from "react";
import { ArrowUpRight, Info, LockKeyhole, CheckCircle2, CircleAlert } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Modal, textBox, labelClass } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { LedgerExport } from "./LedgerExport";
import { displayDate, today, type ScreenProps } from "./books";
import { formatPaise as money, financialYears } from "./financialStatements";
import { reviewStatement } from "./reconciliation";
import { yearEnd } from "./yearEnd";
import "./accounts.css";
import "./yearEnd.css";

export default function YearEndPage({ books, go, save, busy }: ScreenProps) {
  const [info, setInfo] = useState(false);
  const now = today();
  const years = useMemo(() => financialYears(books.postings, now), [books.postings, now]);
  const [through, choose] = useState(() => years.find((y) => y.to < now)!.to);
  const report = useMemo(() => yearEnd(books.postings, through), [books.postings, through]);
  const unmatched = useMemo(
    () => reviewStatement(books, []).open.filter((p) => p.date <= through).length,
    [books, through],
  );
  const drafts = books.invoices.filter((i) => i.status === "draft" && i.date <= through);
  const [confirming, confirm] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const lock = books.company.lockedThrough;
  const locked = !!lock && lock >= through;
  const ready = !locked && through < now && report.balanced;
  const title = locked
    ? "Locked through " + displayDate(lock)
    : through >= now
      ? "Year in progress"
      : !report.balanced
        ? "Trial balance difference"
        : "Open for review";
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || !reason.trim() || busy) return;
    setError("");
    try {
      await save({ type: "closeYear", through, reason: reason.trim() });
      confirm(false);
      setReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not close this year.");
    }
  }
  return (
    <section className="ac year-end">
      <header className="ac-row">
        <div>
          <h1>Year-end close</h1>
          <small>
            {displayDate(report.from)} – {displayDate(through)}
          </small>
        </div>
        <div className="ac-tools">
          <Button variant="ghost-muted" aria-expanded={info} onClick={() => setInfo(!info)}>
            <Info /> More info
          </Button>
          <ControlSelect
            aria-label="Financial year"
            value={through}
            onChange={(e) => choose(e.target.value)}
          >
            {years.map((y) => (
              <option key={y.to} value={y.to}>
                {y.label}
              </option>
            ))}
          </ControlSelect>
          {locked ? (
            <button className="ac-btn" onClick={() => go({ page: "audit" })}>
              Audit & locks <ArrowUpRight size={14} />
            </button>
          ) : (
            <button
              className="ac-btn primary"
              disabled={!ready || busy}
              onClick={() => {
                setError("");
                setReason("");
                confirm(true);
              }}
            >
              <LockKeyhole size={14} />
              Close year
            </button>
          )}
        </div>
      </header>
      {info && (
        <PortalStep guide title="Year-end closing" close={() => setInfo(false)}>
          <div className="grid gap-4">
            <p>
              Only posted entries count. Check stock valuation, tax adjustments and bank differences
              separately. Drafts dated in a locked period cannot be issued with those dates.
            </p>
            <p>
              Closing locks dates without adding vouchers. Raven keeps a continuous ledger, so the
              opening worksheet combines past income and expenses into accumulated profit or loss.
              Do not reimport these balances.
            </p>
          </div>
        </PortalStep>
      )}
      <div className="ac-summary">
        <div className="ac-row">
          <h2 className="flex items-center gap-2" role="status">
            {locked ? (
              <LockKeyhole size={16} />
            ) : report.balanced ? (
              <CheckCircle2 size={16} />
            ) : (
              <CircleAlert size={16} />
            )}
            {title}
          </h2>
          <button className="ac-link" onClick={() => go({ page: "reports" })}>
            Financial reports
            <ArrowUpRight size={14} />
          </button>
        </div>
        <dl>
          <div>
            <dt>Closing debits</dt>
            <dd>{money(report.totals.closing.debit)}</dd>
          </div>
          <div>
            <dt>Closing credits</dt>
            <dd>{money(report.totals.closing.credit)}</dd>
          </div>
          <div>
            <dt>Year’s profit / loss</dt>
            <dd data-result={report.result < 0n ? "loss" : report.result > 0n ? "gain" : undefined}>
              {money(report.result)}
            </dd>
          </div>
        </dl>
        {!report.balanced && (
          <p role="alert">
            Check the opening balances and this year’s debit and credit totals before closing.
          </p>
        )}
      </div>
      <div className="year-review">
        <h2>Review through {displayDate(through)}</h2>
        <div className="year-links">
          {(
            [
              ["banking", "Unmatched bank entries", unmatched],
              ["sales", "Sales drafts", drafts.filter((d) => d.kind === "sale").length],
              ["purchases", "Purchase drafts", drafts.filter((d) => d.kind === "purchase").length],
              ["inventory", "Inventory", null],
              ["gst", "GST review", null],
            ] as const
          ).map(([page, label, count]) => (
            <button key={page} onClick={() => go({ page })}>
              {label}
              {count !== null && <span className={count ? "year-pending" : ""}>{count}</span>}
              <ArrowUpRight size={15} />
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3">
        <div className="ac-row">
          <h2>Opening balances · {displayDate(report.next)}</h2>
          <LedgerExport
            name={"opening-worksheet-" + report.next}
            rows={[
              ["Company", "Opening date", "Account", "Debit (INR)", "Credit (INR)"],
              ...report.rows.map((r) => [
                books.company.name,
                report.next,
                r.account,
                r.amount > 0n ? r.amount : 0n,
                r.amount < 0n ? -r.amount : 0n,
              ]),
            ]}
          />
        </div>
        <div className="year-totals">
          <span>{report.rows.length} opening balances</span>
          <span>
            Debit <b>{money(report.debit)}</b>
          </span>
          <span>
            Credit <b>{money(report.credit)}</b>
          </span>
        </div>
        <div className="ac-grid">
          <table aria-label="Opening balance worksheet">
            <thead>
              <tr>
                <th>Account</th>
                <th className="ac-num">Debit</th>
                <th className="ac-num">Credit</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={(r.derived ? "summary:" : "ledger:") + r.account}>
                  <td>
                    {r.derived ? (
                      <span>
                        {r.account} <small>· Calculated</small>
                      </span>
                    ) : (
                      <button
                        className="ac-link"
                        onClick={() => go({ page: "ledger", account: r.account })}
                      >
                        {r.account}
                        <ArrowUpRight size={13} />
                      </button>
                    )}
                  </td>
                  <td className="ac-num">{r.amount > 0n ? money(r.amount) : "—"}</td>
                  <td className="ac-num">{r.amount < 0n ? money(-r.amount) : "—"}</td>
                </tr>
              ))}
              {!report.rows.length && (
                <tr>
                  <td colSpan={3}>No balances to carry forward.</td>
                </tr>
              )}
              <tr className="ac-sub">
                <td>Total</td>
                <td className="ac-num">{money(report.debit)}</td>
                <td className="ac-num">{money(report.credit)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      {confirming && (
        <Modal
          title={"Close through " + displayDate(through) + "?"}
          close={() => {
            if (!busy) confirm(false);
          }}
        >
          <form onSubmit={submit} className="grid gap-4">
            <p>
              Raven will lock all posting dates through {displayDate(through)} for{" "}
              <bdi>{books.company.name}</bdi>, including earlier years. To reopen, change the date
              lock in Audit & locks.
            </p>
            {(drafts.length > 0 || unmatched > 0) && (
              <p className="text-muted-foreground">
                Still under review · {drafts.length} drafts and {unmatched} unmatched bank entries.
                You can go back and resolve these first. Drafts cannot be issued with locked dates.
              </p>
            )}
            <label className={labelClass}>
              Reason for closing
              <input
                className={textBox}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={300}
                required
              />
            </label>
            <label className="flex items-start gap-2">
              <input className="mt-1" type="checkbox" required />
              I’ve reviewed the balances and any outstanding items.
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => confirm(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!ready || busy || !reason.trim()}>
                {busy ? "Closing…" : "Confirm close"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
