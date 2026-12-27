import { Modal } from "./Common";
import { readBankPdf } from "./bankPdf";
import { canPost } from "./members";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileSpreadsheet, Undo2, FileUp } from "lucide-react";
import { displayDate, type ScreenProps } from "./books";
import { formatPaise } from "./financialStatements";
import {
  reviewBankReferences,
  parseStatement,
  matchTarget,
  maxStatementBytes,
  reviewStatement,
  statementKey,
  type BankEntry,
  type BankMatch,
  type Reconciliation,
  type ReconciliationCommand,
  type StatementRow,
} from "./reconciliation";
import { ControlSelect } from "./ControlSelect";
import "./accounts.css";
import "./reconciliation.css";

const pageSize = 50;
const tabs = ["Statement", "Unmatched in books", "Matched"] as const;
type Tab = (typeof tabs)[number];

export function ReconciliationPage(p: ScreenProps) {
  return <Workspace key={p.books.company.id} {...p} />;
}

function Workspace({ books, save, busy, go, member, route }: ScreenProps) {
  const [showInfo, setShowInfo] = useState(false);
  const [allocationEntry, setAllocationEntry] = useState<BankEntry>();
  const fileInput = useRef<HTMLInputElement>(null);
  const passwordDialog = useRef<HTMLDialogElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const answer = useRef<((password: string | null) => void) | undefined>(undefined);
  const active = useRef<AbortController | undefined>(undefined);
  const [retry, setRetry] = useState(false);
  useEffect(
    () => () => {
      active.current?.abort();
      answer.current?.(null);
    },
    [],
  );
  function askPassword(incorrect: boolean) {
    return new Promise<string | null>((resolve) => {
      answer.current = resolve;
      setRetry(incorrect);
      passwordDialog.current!.showModal();
      passwordField.current!.focus();
    });
  }
  function respond(value: string | null) {
    passwordField.current!.value = "";
    passwordDialog.current!.close();
    answer.current?.(value);
    answer.current = undefined;
  }
  const [statement, setStatement] = useState<{ name: string; rows: StatementRow[] }>();
  const target = route.page === "banking" ? route.postingId : undefined;
  const [tab, setTab] = useState<Tab>(target ? "Unmatched in books" : "Statement");
  const [reading, setReading] = useState(false);
  const [hideMatched, setHideMatched] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selection, setSelection] = useState<{ key: string; id: string }>();
  const disabled = busy || reading;
  const [batch, setBatch] = useState<{
    revision: number;
    rows: StatementRow[];
    matches: BankMatch[];
    excluded: Set<string>;
  }>();
  const review = useMemo(() => reviewStatement(books, statement?.rows ?? []), [books, statement]);
  const { byId, open } = review;
  const [page, setPage] = useState(() => {
    const index = target ? open.findIndex((row) => row.id === target) : -1;
    return index < 0 ? 0 : Math.floor((open.length - 1 - index) / pageSize);
  });
  const references = useMemo(() => {
    const references = new Map(books.payments.map((p) => [p.id, p.reference]));
    for (const voucher of books.vouchers) references.set(voucher.id, voucher.reference);
    for (const note of books.notes)
      if (note.refund && !note.reversed) references.set(note.id, note.refund.reference);
    for (const advance of books.advances ?? []) {
      references.set(advance.id, advance.reference);
      for (const event of advance.events) {
        if (event.type === "refund") references.set(event.id, event.reference);
      }
    }
    return references;
  }, [books]);
  const label = useMemo(() => {
    const parties = new Map(books.parties.map((p) => [p.id, p.name]));
    return (p: BankEntry) => {
      const reference = references.get(p.voucherId ?? p.groupId);
      return [
        p.memo,
        parties.get(p.partyId),
        p.advanceId && p.memo.endsWith(" · " + reference) ? "" : reference,
      ]
        .filter(Boolean)
        .join(" · ");
    };
  }, [books, references]);
  const matched = books.reconciliations;
  const { preview, suggestions: allSuggestions } = useMemo(
    () => reviewBankReferences(review, references, matched),
    [review, references, matched],
  );
  const lockedThrough = books.company.lockedThrough ?? "";
  const suggestions = allSuggestions.filter((r) => r.date > lockedThrough);
  const counts = {
    Statement: preview.length,
    "Unmatched in books": open.length,
    Matched: matched.length,
  };
  const pending = preview.filter((r) => !r.match);
  const shown = hideMatched ? pending : preview;
  const length = tab === "Statement" ? shown.length : counts[tab];
  const start = Math.min(page, Math.max(0, Math.ceil(length / pageSize) - 1)) * pageSize;
  const end = Math.min(start + pageSize, length);
  const visible = shown.slice(start, end);
  const stale = batch && (batch.revision !== books.revision || batch.rows !== statement?.rows);
  const selected = batch?.matches.filter((match) => !batch.excluded.has(match.postingId)) ?? [];

  function confirmBatch() {
    if (!batch || stale || disabled || !canPost(member) || !selected.length) return;
    setBatch(undefined);
    void commit({ type: "reconcileBank", matches: selected });
  }

  function switchTab(next: Tab) {
    setTab(next);
    setPage(0);
    setSelection(undefined);
    setNotice("");
  }

  async function read(file: File) {
    const controller = new AbortController();
    active.current = controller;
    setReading(true);
    setError("");
    setNotice("");
    try {
      if (file.size > maxStatementBytes) throw new Error("Choose a file of 2 MB or less.");
      const buffer = await file.arrayBuffer();
      let rows: StatementRow[] | undefined;
      if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
        rows = await readBankPdf(buffer, askPassword, controller.signal);
        if (!rows) return;
      } else {
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
        } catch {
          throw new Error("Save your statement as UTF-8 CSV and try again.");
        }
        rows = parseStatement(text);
      }
      setHideMatched(false);
      setStatement({ name: file.name, rows });
      switchTab("Statement");
    } catch (e) {
      setError(
        file.name + " · " + (e instanceof Error ? e.message : "Could not read this statement."),
      );
    } finally {
      active.current = undefined;
      setReading(false);
    }
  }

  async function commit(command: ReconciliationCommand) {
    setError("");
    setNotice("");
    try {
      await save(command);
      setSelection(undefined);
      setNotice(
        command.type === "unreconcileBank"
          ? "Match removed."
          : command.matches.length === 1
            ? "Match saved."
            : command.matches.length + " matches saved.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    }
  }
  function undo(match: Reconciliation) {
    if (match.date <= lockedThrough) return <small>Period locked</small>;
    return (
      <button
        className="ac-link"
        disabled={disabled || !canPost(member)}
        onClick={() => void commit({ type: "unreconcileBank", id: match.id })}
      >
        <Undo2 size={14} /> Undo match
      </button>
    );
  }
  function amount(value: number) {
    return (
      <td className="ac-num">
        <span className={value > 0 ? "re-in" : "re-out"}>
          {value > 0 ? "+" : ""}
          {formatPaise(value)}
        </span>
      </td>
    );
  }
  function detail(row: StatementRow) {
    return (
      <td className="ac-memo">
        {row.description}
        {row.reference && <small>{row.reference}</small>}
      </td>
    );
  }
  function allocations(posting: BankEntry) {
    return (
      posting.allocations && (
        <button className="ac-link block mt-1" onClick={() => setAllocationEntry(posting)}>
          View allocations
        </button>
      )
    );
  }
  function entry(posting: BankEntry | undefined) {
    const advanceId = posting?.advanceId;
    return posting ? (
      <>
        {label(posting)}
        <small>
          Bank {posting.debit ? "Dr" : "Cr"} · {posting.id.slice(0, 8)}
          {advanceId && (
            <button
              className="ac-link ml-2"
              onClick={() => go({ page: "advances", id: advanceId })}
            >
              Open advance
            </button>
          )}
        </small>
        {allocations(posting)}
      </>
    ) : (
      "Entry unavailable"
    );
  }

  const openButton = (
    <button
      className="ac-btn primary"
      disabled={disabled}
      onClick={() => fileInput.current?.click()}
    >
      <FileUp size={15} />
      {reading ? "Reading…" : statement ? "Replace statement" : "Open"}
    </button>
  );
  return (
    <section className="ac re-bank">
      {batch && (
        <Modal title="Review exact matches" split close={() => setBatch(undefined)}>
          <div className="re-review">
            {stale ? (
              <p role="alert">The books or statement changed. Close and review again.</p>
            ) : (
              <>
                <p>
                  Each pair has a unique date, amount and direction in the open entries. Check both
                  sides and clear any uncertain pairs. No entries will be created.
                </p>
                <div className="re-pairs" tabIndex={0}>
                  <table>
                    <thead>
                      <tr>
                        <th>Include</th>
                        <th>Date</th>
                        <th>Statement</th>
                        <th>Amount</th>
                        <th>Bank entry</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batch.matches.map((match) => {
                        const posting = byId.get(match.postingId)!;
                        return (
                          <tr key={match.postingId}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={
                                  "Include " +
                                  match.description +
                                  " " +
                                  displayDate(match.date) +
                                  " " +
                                  formatPaise(match.amount)
                                }
                                checked={!batch.excluded.has(match.postingId)}
                                onChange={(event) => {
                                  const excluded = new Set(batch.excluded);
                                  if (event.target.checked) excluded.delete(match.postingId);
                                  else excluded.add(match.postingId);
                                  setBatch({ ...batch, excluded });
                                }}
                              />
                            </td>
                            <td>{displayDate(match.date)}</td>
                            {detail(match)}
                            {amount(match.amount)}
                            <td>
                              {label(posting)}
                              <small>{posting.id.slice(0, 8)}</small>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <div className="ac-tools">
              <button className="ac-btn" onClick={() => setBatch(undefined)}>
                Cancel
              </button>
              <button
                className="ac-btn primary"
                onClick={confirmBatch}
                disabled={disabled || stale || !canPost(member) || !selected.length}
              >
                <Check size={15} /> Confirm {selected.length}{" "}
                {selected.length === 1 ? "match" : "matches"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {allocationEntry && (
        <Modal title="Bank allocations" close={() => setAllocationEntry(undefined)}>
          <div className="re-allocations">
            {allocationEntry.allocations?.map((line) => (
              <div key={line.id}>
                <span>{line.memo}</span>
                <span>{formatPaise(line.debit || line.credit)}</span>
              </div>
            ))}
          </div>
        </Modal>
      )}
      <dialog
        ref={passwordDialog}
        className="re-password"
        aria-labelledby="re-unlock"
        onCancel={(e) => {
          e.preventDefault();
          respond(null);
        }}
      >
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            respond(passwordField.current!.value);
          }}
        >
          <h2 id="re-unlock">Unlock statement</h2>
          <small>The password stays on this device and is used only to open this PDF.</small>
          {retry && <p role="alert">Incorrect password. Try again.</p>}
          <input
            required
            ref={passwordField}
            aria-label="PDF password"
            type="password"
            autoComplete="off"
            placeholder="PDF password"
          />
          <div className="ac-tools">
            <button type="button" className="ac-btn" onClick={() => respond(null)}>
              Cancel
            </button>
            <button className="ac-btn primary">Unlock PDF</button>
          </div>
        </form>
      </dialog>
      <header className="ac-row">
        <h1>Bank reconciliation</h1>
        <div className="ac-tools">
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv,.pdf,application/pdf"
            hidden
            aria-label="Bank statement CSV or PDF"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void read(file);
            }}
          />
          {statement && (
            <button
              className="ac-btn"
              disabled={disabled}
              onClick={() => {
                setStatement(undefined);
                setError("");
                switchTab("Statement");
              }}
            >
              Clear preview
            </button>
          )}
          {(statement || tab !== "Statement") && openButton}
        </div>
      </header>
      <div className="ac-row">
        <div className="ac-tabs">
          {tabs.map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => switchTab(t)}>
              {t} · {counts[t]}
            </button>
          ))}
        </div>
        <small role="status">{notice}</small>
      </div>
      {error && <p role="alert">{error}</p>}
      {tab === "Statement" && !statement && (
        <div className="ac-empty">
          <FileSpreadsheet />
          <h2>Open a bank statement</h2>
          <p>CSV or text PDF &middot; Up to 2 MB and 5,000 rows</p>
          <div className="ac-tools">
            {openButton}
            <button className="ac-link" onClick={() => setShowInfo(true)}>
              More info
            </button>
          </div>
          <small>Your file stays on this device. Only confirmed matches are saved.</small>
        </div>
      )}
      {showInfo && (
        <Modal title="Bank statement formats" close={() => setShowInfo(false)} wide>
          <div className="re-format">
            <strong>UTF-8 CSV</strong>
            <p>
              Use YYYY-MM-DD or DD/MM/YYYY. Enter rupees in Debit for money out or Credit for money
              in. Reference is optional.
            </p>
            <code>
              Date,Description,Debit,Credit,Reference
              <br />
              2026-04-18,UPI receipt,,1250.50,UTR001
              <br />
              2026-04-19,Bank fee,25.00,,FEE002
            </code>
            <p>
              For a single Amount column, use negative values for money out and omit type or
              direction columns.
            </p>
            <a
              className="ac-link"
              href="data:text/csv;charset=utf-8,Date%2CDescription%2CDebit%2CCredit%2CReference%0D%0A"
              download="bank-statement.csv"
            >
              Download template
            </a>
            <strong>Text PDF</strong>
            <p>
              Use up to 100 pages with aligned headings repeated on each page and one transaction
              per line. Value dates, numeric balances and page numbers are supported. For scans,
              logos, extra text or wrapped lines, export a CSV.
            </p>
          </div>
        </Modal>
      )}
      {tab === "Statement" && statement && (
        <div className="ac-row">
          <div className="re-summary">
            <h2>
              <bdi>{statement.name}</bdi> ·{" "}
              {pending.length ? pending.length + " unmatched" : "All matched"}
            </h2>
            <small>
              Check all {preview.length} rows against the original before confirming. Suggestions
              require the same date, amount and direction. A split payment matches one row for its
              active total.
            </small>
          </div>
          {preview.length > pending.length && (
            <button
              className="ac-link"
              onClick={() => {
                setHideMatched(!hideMatched);
                setPage(0);
                setSelection(undefined);
              }}
            >
              {hideMatched ? "Show all rows" : "Hide matched"}
            </button>
          )}
          {!!suggestions.length && (
            <button
              disabled={disabled || !canPost(member)}
              className="ac-btn primary"
              onClick={() =>
                setBatch({
                  revision: books.revision,
                  rows: statement.rows,
                  matches: suggestions.slice(0, 100),
                  excluded: new Set(),
                })
              }
            >
              Review {suggestions.length > 100 ? "100 of " : ""}
              {suggestions.length} exact {suggestions.length === 1 ? "match" : "matches"}
            </button>
          )}
        </div>
      )}
      {tab !== "Statement" && (
        <small>
          {tab === "Matched"
            ? "Undo a match to reopen the Bank entry and all its allocations."
            : "Payment and advance corrections stay in the ledger. Match actual refunds separately. A statement credit corresponds to a Bank debit in your books."}
        </small>
      )}
      {!length && tab !== "Statement" && (
        <div className="ac-empty">
          <FileSpreadsheet />
          <h2>{tab === "Matched" ? "No saved matches yet" : "No unmatched Bank entries"}</h2>
        </div>
      )}
      {!!length && (
        <div className="ac-grid" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Date</th>
                {tab !== "Unmatched in books" && <th scope="col">Statement</th>}
                <th scope="col" className="ac-num">
                  Money in / out
                </th>
                <th scope="col">Bank entry</th>
                {tab !== "Unmatched in books" && <th scope="col">Review</th>}
              </tr>
            </thead>
            <tbody>
              {tab === "Statement" &&
                visible.map(({ row, match, candidates, suggestion, checkReference }) => {
                  const key = statementKey(row);
                  const selecting = selection?.key === key;
                  const choice =
                    suggestion ??
                    (selecting ? candidates.find((p) => p.id === selection.id) : undefined);
                  return (
                    <tr key={key}>
                      <td>{displayDate(row.date)}</td>
                      {detail(row)}
                      {amount(row.amount)}
                      <td className="ac-memo">
                        {checkReference && (
                          <strong className="re-reference-warning">
                            Check references before matching. They differ or appear elsewhere.
                          </strong>
                        )}
                        {match ? (
                          entry(byId.get(match.postingId))
                        ) : suggestion ? (
                          entry(suggestion)
                        ) : !candidates.length ? (
                          <small>No open entry for this date and amount</small>
                        ) : selecting ? (
                          <>
                            <ControlSelect
                              aria-label={"Bank entry for " + row.description}
                              value={choice?.id ?? ""}
                              onChange={(e) => setSelection({ key, id: e.target.value })}
                            >
                              <option value="">Choose an entry</option>
                              {candidates.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {label(p)} · {p.id.slice(0, 8)}
                                </option>
                              ))}
                            </ControlSelect>
                            {choice && allocations(choice)}
                          </>
                        ) : (
                          <button className="ac-link" onClick={() => setSelection({ key, id: "" })}>
                            Choose entry ({candidates.length})
                          </button>
                        )}
                      </td>
                      <td>
                        {match ? (
                          <span className="ac-tag Received">Matched</span>
                        ) : row.date <= lockedThrough ? (
                          <small>Period locked</small>
                        ) : choice ? (
                          <button
                            className="ac-btn"
                            disabled={disabled || !canPost(member)}
                            onClick={() =>
                              void commit({
                                type: "reconcileBank",
                                matches: [{ ...row, ...matchTarget(choice) }],
                              })
                            }
                          >
                            Confirm match
                          </button>
                        ) : (
                          <span className="ac-tag">
                            {candidates.length ? "Review" : "Unmatched"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              {tab === "Unmatched in books" &&
                open
                  .slice(length - end, length - start)
                  .reverse()
                  .map((p) => (
                    <tr key={p.id} className={target === p.id ? "bg-quiet" : undefined}>
                      <td>{displayDate(p.date)}</td>
                      {amount(p.debit - p.credit)}
                      <td className="ac-memo">{entry(p)}</td>
                    </tr>
                  ))}
              {tab === "Matched" &&
                matched
                  .slice(length - end, length - start)
                  .reverse()
                  .map((r) => (
                    <tr key={r.id}>
                      <td>{displayDate(r.date)}</td>
                      {detail(r)}
                      {amount(r.amount)}
                      <td className="ac-memo">{entry(byId.get(r.postingId))}</td>
                      <td>{undo(r)}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      )}
      {length > pageSize && (
        <div className="ac-row">
          <small>
            {start + 1}–{end} of {length}
          </small>
          <div className="ac-tools">
            <button
              className="ac-btn"
              disabled={!start}
              onClick={() => setPage(start / pageSize - 1)}
            >
              Previous
            </button>
            <button
              className="ac-btn"
              disabled={end === length}
              onClick={() => setPage(start / pageSize + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
