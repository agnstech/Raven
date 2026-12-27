import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  LockKeyhole,
  Search,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { Input } from "~/components/ui/input";
import { Modal } from "./Common";
import { displayDate, today, type ScreenProps } from "./books";
import { indiaDate } from "./portal";
import { formatPaise } from "./financialStatements";
import { ControlBoard } from "./ControlBoard";
import { ControlSelect } from "./ControlSelect";
import { controlQueue, type Queue, type Task } from "./controlQueue";
import { previousMonth } from "./monthClose";
import { ApprovalQueue } from "./ApprovalQueue";
import { loadStatus } from "./BackupStatus";
import "./accounts.css";
import "./controlCentre.css";

function Protection({ go }: Pick<ScreenProps, "go">) {
  const [status, set] = useState("Checking backup…");
  useEffect(() => {
    const ctl = new AbortController();
    async function refresh() {
      try {
        const state = await loadStatus(
          "GET",
          AbortSignal.any([ctl.signal, AbortSignal.timeout(10000)]),
        );
        if (!ctl.signal.aborted)
          set(
            state.failed || state.mirror?.failed || state.unreadable
              ? "Check backup"
              : state.verified
                ? "Backup verified · " +
                  new Date(state.verified.modified).toLocaleDateString("en-GB")
                : "First backup pending",
          );
      } catch {
        if (!ctl.signal.aborted) set("Backup status unavailable");
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("raven-backup-check", refresh);
    return () => {
      ctl.abort();
      window.clearInterval(timer);
      window.removeEventListener("raven-backup-check", refresh);
    };
  }, []);
  return (
    <button className="ac-btn" onClick={() => go({ page: "settings", section: "protection" })}>
      <ShieldCheck size={15} />
      {status}
      <ArrowUpRight size={14} />
    </button>
  );
}

const all = "All actions";
function WorkList({
  groups,
  go,
  initial,
}: {
  groups: Queue[];
  go: ScreenProps["go"];
  initial: string;
}) {
  const [selection, select] = useState(initial || all);
  const [query, search] = useState("");
  const [offset, move] = useState(0);
  const term = query.trim().toLowerCase();
  const options = useMemo(() => {
    const forecast = groups.find((g) => g.label === "30-day forecast");
    return forecast
      ? [
          ...groups,
          { label: "Expected receipts", rows: forecast.rows.filter((r) => r.kind === "sale") },
          { label: "Expected payments", rows: forecast.rows.filter((r) => r.kind === "purchase") },
        ]
      : groups;
  }, [groups]);
  const entries = useMemo(() => {
    const current = options.find((g) => g.label === selection);
    if (current) return current.rows.map((row) => ({ row, label: current.label }));
    const result: { row: Task; label: string }[] = [];
    let available = groups.filter((g) => g.label !== "30-day forecast" && g.rows.length);
    for (let i = 0; available.length; i++) {
      for (const g of available) result.push({ row: g.rows[i]!, label: g.label });
      available = available.filter((g) => g.rows.length > i + 1);
    }
    return result;
  }, [options, selection, groups]);
  const rows = useMemo(
    () =>
      term
        ? entries.filter(({ row: r, label }) =>
            [label, r.name, r.detail, r.value].join(" ").toLowerCase().includes(term),
          )
        : entries,
    [entries, term],
  );
  const start = offset >= rows.length ? 0 : offset;
  const end = Math.min(start + 25, rows.length);
  return (
    <section className="cc-work" id="cc-work" tabIndex={-1}>
      <header className="ac-row">
        <h2>
          Action list <span>{rows.length.toLocaleString("en-IN")}</span>
        </h2>
        <div className="ac-tools">
          <label className="ac-search">
            <Search size={15} />
            <Input
              unstyled
              type="search"
              placeholder="Search actions"
              aria-label="Search actions"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                move(0);
              }}
            />
          </label>
          <ControlSelect
            aria-label="Action category"
            value={selection}
            onChange={(e) => {
              select(e.target.value);
              search("");
              move(0);
            }}
          >
            <option value={all}>{all}</option>
            {options.map((g) => (
              <option key={g.label} value={g.label}>
                {g.label} ({g.rows.length})
              </option>
            ))}
          </ControlSelect>
        </div>
      </header>
      {!rows.length ? (
        <div className="cc-empty">
          <strong>{term ? "No matching actions" : "Nothing to review here"}</strong>
          <small>
            {term
              ? "Try another name, detail or amount."
              : selection === all
                ? "There are no open items in this view."
                : "Choose another category to continue."}
          </small>
        </div>
      ) : (
        <>
          <div className="cc-columns" aria-hidden="true">
            <span>Category</span>
            <span>Party or item</span>
            <span>Details</span>
            <span>Amount or status</span>
          </div>
          {rows.slice(start, end).map(({ row: r, label }, i) => (
            <button
              className="cc-entry"
              key={label + ":" + JSON.stringify(r.route) + ":" + (i + start)}
              onClick={() => go(r.route)}
            >
              <span>{label}</span>
              <strong>{r.name}</strong>
              <small>
                {r.overdue && <span className="cc-late">Overdue</span>}
                {r.detail}
              </small>
              <span>{r.value}</span>
              <ChevronRight size={14} />
            </button>
          ))}
          {rows.length > 25 && (
            <div className="ac-row p-3">
              <small>
                {start + 1}–{end} of {rows.length.toLocaleString("en-IN")}
              </small>
              <div className="ac-tools">
                <button className="ac-btn" disabled={!start} onClick={() => move(start - 25)}>
                  Previous
                </button>
                <button className="ac-btn" disabled={end === rows.length} onClick={() => move(end)}>
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
export default function ControlCentre(p: ScreenProps & { stale: boolean }) {
  const { books, route, go, member, stale } = p;
  const [clock, tick] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => tick(Date.now()), 60000);
    return () => window.clearInterval(t);
  }, []);
  const day = today(),
    india = indiaDate(),
    latest = previousMonth(day);
  const period = route.page === "control" ? route.month : "";
  const closing = period === "previous" ? latest : (period ?? "");
  const owner = !member;
  const { groups, forecast, review } = useMemo(
    () => controlQueue(books, day, india, closing, owner),
    [books, day, india, closing, owner],
  );
  const [selection, choose] = useState({ label: "", key: 0 });
  const [sign, setSign] = useState<{ revision: number; through: string }>();
  const [reason, note] = useState("");
  const [error, fail] = useState("");
  const { journal, discrepancy, through } = review;
  const locked = (books.company.lockedThrough ?? "") >= through;
  const ready =
    owner &&
    !locked &&
    !p.busy &&
    !stale &&
    journal.balanced &&
    !discrepancy &&
    !!closing &&
    through < day;
  const count = groups.reduce((n, g) => n + g.rows.length, 0);
  const [approved, confirm] = useState(false);
  function periodView(month: string) {
    choose({ label: "", key: 0 });
    go(month ? { page: "control", month } : { page: "control" });
  }
  async function close() {
    if (
      !ready ||
      !approved ||
      !reason.trim() ||
      sign?.revision !== books.revision ||
      sign.through !== through
    )
      return;
    try {
      await p.save({ type: "closeMonth", through, reason: reason.trim(), reviewed: true });
      setSign(undefined);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to close month.");
    }
  }
  const pending = books.invoices.filter(
    (d) => d.status === "draft" && d.approval && !d.approval.returned,
  ).length;
  return (
    <section className="ac cc">
      <header className="ac-row">
        <div>
          <h1>Control centre</h1>
          <small>
            {closing
              ? "Month-end review · through " + displayDate(through)
              : displayDate(day) +
                " · " +
                new Date(clock).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
          </small>
        </div>
        <div className="ac-tools">
          {owner && <Protection go={go} />}
          <div className="cc-toggle">
            <button aria-pressed={!closing} onClick={() => periodView("")}>
              Today
            </button>
            <button aria-pressed={!!closing} onClick={() => periodView(closing || latest)}>
              Month-end
            </button>
          </div>
        </div>
      </header>
      {closing ? (
        <>
          <div className="ac-row">
            <div className="ac-tools">
              <input
                className="ac-btn"
                type="month"
                aria-label="Month to review"
                min="1900-01"
                max={latest}
                value={closing}
                onChange={(e) => {
                  const m = e.target.value;
                  if (m && e.target.validity.valid) periodView(m);
                }}
              />
              <button className="ac-btn" onClick={() => go({ page: "gst", month: closing })}>
                GST review <ArrowUpRight size={14} />
              </button>
              <button className="ac-btn" onClick={() => go({ page: "gstrmatch", month: closing })}>
                GSTR-2B <ArrowUpRight size={14} />
              </button>
              <button className="ac-btn" onClick={() => go({ page: "audit" })}>
                Audit &amp; locks
              </button>
            </div>
            {locked ? (
              <strong>Locked through {displayDate(books.company.lockedThrough!)}</strong>
            ) : owner ? (
              <button
                className="ac-btn primary"
                disabled={!ready}
                onClick={() => {
                  fail("");
                  note("");
                  confirm(false);
                  setSign({ through, revision: books.revision });
                }}
              >
                <LockKeyhole size={14} />
                Close month
              </button>
            ) : (
              <small>Only the owner can close a month.</small>
            )}
          </div>
          <div className="cc-metrics">
            <div>
              <small>Debits through close</small>
              <strong>{formatPaise(journal.debit)}</strong>
            </div>
            <div>
              <small>Credits through close</small>
              <strong>{formatPaise(journal.credit)}</strong>
            </div>
            <button onClick={() => go({ page: "ledger" })}>
              <small>Journal integrity</small>
              <strong>
                {journal.balanced
                  ? "Balanced"
                  : journal.differences + " differences · " + journal.invalid + " invalid"}
              </strong>
            </button>
            <button onClick={() => go({ page: "gst", month: closing })}>
              <small>GST postings this month</small>
              <strong>{discrepancy ? "Check differences" : "Balanced"}</strong>
            </button>
          </div>
          <small>
            {!journal.balanced || discrepancy ? "Resolve posting differences before close. " : ""}
            {count === 1 ? "1 entry to review." : count + " entries to review."} Bank items, drafts,
            recurring sales and advances include earlier periods. Exceptions require judgement.
            Closing locks postings and bank matches through this date.
          </small>
        </>
      ) : (
        <ControlBoard
          books={books}
          go={go}
          forecast={forecast}
          groups={groups}
          pending={member?.role === "viewer" ? 0 : pending}
          show={(label) => {
            const approvals = label === "Approvals";
            if (!approvals) choose({ label, key: selection.key + 1 });
            requestAnimationFrame(() => {
              const el = document.getElementById(approvals ? "cc-approvals" : "cc-work");
              el?.focus({ preventScroll: true });
              el?.scrollIntoView({ block: "start" });
            });
          }}
        />
      )}
      <WorkList
        key={closing + ":" + selection.key}
        initial={selection.label}
        groups={groups}
        go={go}
      />
      {!closing && (
        <div id="cc-approvals" tabIndex={-1}>
          <ApprovalQueue {...p} busy={p.busy || stale} />
        </div>
      )}
      {sign && (
        <Modal
          title={"Close through " + displayDate(sign.through)}
          close={() => setSign(undefined)}
        >
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void close();
            }}
          >
            <p>
              This locks dates up to and including this month-end. No entries are posted. To reopen,
              change the lock in Audit &amp; locks.
            </p>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => confirm(e.target.checked)}
              />
              I reviewed drafts, bank matches, stock, advances, tax totals and remaining exceptions.
            </label>
            <label>
              Review note
              <Input
                required
                maxLength={300}
                value={reason}
                onChange={(e) => note(e.target.value)}
              />
            </label>
            {(stale || sign.revision !== books.revision || sign.through !== through || error) && (
              <p role="alert" className="flex gap-2">
                <TriangleAlert size={16} />
                {error || "Books changed. Reopen the review."}
              </p>
            )}
            <div className="ac-tools">
              <button type="button" className="ac-btn" onClick={() => setSign(undefined)}>
                Cancel
              </button>
              <button
                className="ac-btn primary"
                disabled={
                  !ready ||
                  !approved ||
                  !reason.trim() ||
                  sign.revision !== books.revision ||
                  sign.through !== through
                }
              >
                Confirm and lock
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
