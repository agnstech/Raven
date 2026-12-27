import { MigrationPanel } from "./MigrationPanel";
import { MigrationHelp } from "./MigrationHelp";
import { useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "~/components/ui/button";
import { displayDate, today, type ScreenProps } from "./books";
import { Modal } from "./Common";
import { DateField } from "./DateField";
import { formatPaise } from "./financialStatements";
import { openingSample, previewOpenings } from "./openingImport";
import { paymentDueDate } from "./quotations";
import "./accounts.css";
import "./openingImport.css";

type Preview = ReturnType<typeof previewOpenings>;

function Totals({ totalDebit, totalCredit }: Preview) {
  const difference = totalDebit - totalCredit;
  return (
    <dl className="oi-totals">
      <div>
        <dt>Account debits</dt>
        <dd>{formatPaise(totalDebit)}</dd>
      </div>
      <div>
        <dt>Account credits</dt>
        <dd>{formatPaise(totalCredit)}</dd>
      </div>
      <div>
        <dt>Opening equity · net</dt>
        <dd>
          {difference === 0n
            ? "₹0 · Balanced"
            : difference > 0n
              ? `Credit ${formatPaise(difference)}`
              : `Debit ${formatPaise(-difference)}`}
        </dd>
      </div>
    </dl>
  );
}

export function OpeningImportPage(p: ScreenProps) {
  return <ImportForm key={p.books.company.id} {...p} />;
}

function ImportForm(p: ScreenProps) {
  const { company, customAccounts, vouchers } = p.books;
  const input = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(today);
  const [validDate, setValidDate] = useState(true);
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState("");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState("");
  const register = () => p.go({ page: "vouchers" });
  const lock = company.lockedThrough;
  const max = today();
  const closed = !!lock && lock >= max;
  const preview = useMemo(() => {
    if (!file) return;
    try {
      return previewOpenings(file.text, { customAccounts: customAccounts ?? [], vouchers });
    } catch (err) {
      return err instanceof Error ? err.message : "Check the CSV format and try again.";
    }
  }, [file, customAccounts, vouchers]);
  const batch = typeof preview === "string" ? undefined : preview;
  const error = typeof preview === "string" ? preview : failure;
  const issues = batch?.rows.filter((row) => row.error) ?? [];
  const filtered = issuesOnly && issues.length > 0;
  const count = batch?.rows.length ?? 0;
  const label = `${count} opening ${count === 1 ? "balance" : "balances"}`;
  const ready =
    !!count && !issues.length && validDate && !!date && date <= max && (!lock || date > lock);

  async function open(source: File) {
    setFile(undefined);
    setSaved("");
    setFailure("");
    setIssuesOnly(false);
    setConfirming(false);
    setReading(true);
    try {
      if (source.size > 1024 * 1024) throw new Error("Choose a CSV file of 1 MiB or less.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await source.arrayBuffer());
      setFile({ name: source.name, text });
    } catch (err) {
      setFailure(
        err instanceof TypeError
          ? "Save the file as a UTF-8 CSV and try again."
          : err instanceof Error
            ? err.message
            : "Could not read the file. Choose another CSV.",
      );
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (!confirming || !batch || !ready || p.busy) return;
    setFailure("");
    try {
      await p.save({
        type: "importOpenings",
        date,
        rows: batch.rows.map(({ account, debit, credit }) => ({ account, debit, credit })),
      });
      setSaved(`Posted ${label} on ${displayDate(date)}.`);
      setFile(undefined);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not import opening balances.");
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div className="ac opening-import">
      <div>
        <Button variant="link" size="sm" onClick={register}>
          <ArrowLeft />
          Vouchers
        </Button>
      </div>
      <header className="ac-row">
        <div>
          <h1>Import opening balances</h1>
          <p>
            Post one opening voucher per account in <strong>{company.name}</strong>.
          </p>
        </div>
        <a
          className="ac-btn"
          download="raven-opening-balances.csv"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + openingSample)}`}
        >
          <Download size={15} />
          Download sample
        </a>
      </header>
      {!p.member && <MigrationPanel {...p} />}
      {saved && (
        <div className="ac-row oi-panel" role="status">
          <div>
            <h2 className="ac-tools oi-ready">
              <CheckCircle2 size={17} />
              {saved}
            </h2>
            <p>To correct a balance, reverse its opening voucher and post the replacement.</p>
          </div>
          <Button onClick={register}>View vouchers</Button>
        </div>
      )}
      <section className="ac-row oi-panel">
        <div className="oi-file">
          <FileSpreadsheet size={22} />
          <div>
            <h2 dir="auto">{file?.name ?? "Opening balances CSV"}</h2>
            <p>UTF-8 CSV · Up to 500 rows · 1 MiB max</p>
          </div>
        </div>
        <input
          ref={input}
          hidden
          type="file"
          accept=".csv,text/csv"
          aria-label="Opening balances CSV"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void open(selected);
          }}
        />
        <Button
          variant={file || saved ? "outline" : "default"}
          disabled={reading || p.busy}
          onClick={() => input.current?.click()}
        >
          <Upload />
          {reading ? "Reading…" : file ? "Replace" : "Open"}
        </Button>
      </section>
      {!batch && error && <p role="alert">{error}</p>}
      {!saved && (
        <section className="ac-row">
          <div>
            <h2>Posting date</h2>
            <p role={closed ? "alert" : undefined}>
              {lock && `Books are locked through ${displayDate(lock)}. `}
              {closed
                ? "No posting dates are available."
                : "Use one date for all vouchers, up to and including today."}
            </p>
          </div>
          <div className="oi-date">
            <DateField
              required
              aria-label="Posting date"
              value={date}
              min={lock ? paymentDueDate(lock, 1) : undefined}
              max={max}
              disabled={closed || p.busy}
              onValidityChange={setValidDate}
              onChange={(event) => {
                setDate(event.target.value);
                if (batch) setFailure("");
              }}
            />
          </div>
        </section>
      )}
      {!batch && !saved && (
        <section className="oi-panel oi-guide">
          <h2>Prepare your file</h2>
          <MigrationHelp />
          <p>
            Use these headers. Enter one positive amount per row in rupees, such as 1250.50. Leave
            the other amount blank.
          </p>
          <code>Account,Debit,Credit</code>
          <p>
            <strong>Debit</strong> Cash, Bank, Other assets or an active custom asset account.
            <br />
            <strong>Credit</strong> Capital, Other liabilities or an active custom account in either
            group.
          </p>
          <p>
            Use each existing account name once. Raven offsets each voucher against Opening equity.
            Leave that account out of the file.
          </p>
        </section>
      )}
      {batch && (
        <>
          <div className="ac-row">
            <h2>Review balances</h2>
            <div className="ac-tabs" role="group" aria-label="Preview rows">
              <button aria-pressed={!filtered} onClick={() => setIssuesOnly(false)}>
                All rows ({count})
              </button>
              <button
                aria-pressed={filtered}
                disabled={!issues.length}
                onClick={() => setIssuesOnly(true)}
              >
                Needs attention ({issues.length})
              </button>
            </div>
          </div>
          <div className="ac-grid" tabIndex={0} role="region" aria-label="Opening balances preview">
            <table>
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Account</th>
                  <th className="ac-num">Debit</th>
                  <th className="ac-num">Credit</th>
                  <th>Check</th>
                </tr>
              </thead>
              <tbody>
                {(filtered ? issues : batch.rows).map((row) => (
                  <tr key={row.line}>
                    <td>{row.line}</td>
                    <td dir="auto">{row.account || "—"}</td>
                    <td className="ac-num">{row.debit ? formatPaise(row.debit) : "—"}</td>
                    <td className="ac-num">{row.credit ? formatPaise(row.credit) : "—"}</td>
                    <td className={row.error ? "oi-issue" : "oi-ready"}>{row.error || "Ready"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!issues.length && <Totals {...batch} />}
          {failure && <p role="alert">{failure}</p>}
          <footer className="ac-row">
            {issues.length ? (
              <p role="alert">
                Fix all flagged rows and replace the CSV. No rows can post until every row passes.
              </p>
            ) : (
              <p>Each account gets one voucher with an opposite entry in Opening equity.</p>
            )}
            <Button disabled={!ready || p.busy} onClick={() => setConfirming(true)}>
              Import {label}
            </Button>
          </footer>
          {confirming && (
            <Modal
              wide
              title={`Import ${label}?`}
              close={() => {
                if (!p.busy) setConfirming(false);
              }}
            >
              <p>
                Post to <strong>{company.name}</strong> on <strong>{displayDate(date)}</strong>. If
                any row fails, Raven saves none of the vouchers.
              </p>
              <Totals {...batch} />
              <p>
                Each voucher offsets its account against Opening equity. To correct a balance,
                reverse that opening voucher and post its replacement.
              </p>
              {!ready && (
                <p role="alert">Check the posting date and flagged rows before importing.</p>
              )}
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <Button variant="outline" disabled={p.busy} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
                <Button disabled={!ready || p.busy} onClick={save}>
                  {p.busy ? "Importing…" : "Confirm import"}
                </Button>
              </div>
            </Modal>
          )}
        </>
      )}
    </div>
  );
}
