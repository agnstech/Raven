import { MigrationHelp } from "./MigrationHelp";
import { useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Modal } from "./Common";
import type { Party, ScreenProps } from "./books";
import {
  fields,
  labels,
  matchColumns,
  maxContacts,
  parseContactCsv,
  previewContacts,
  template,
  type ContactCsv,
} from "./contactImport";
import { ControlSelect } from "./ControlSelect";
import "./accounts.css";
import "./contactImport.css";

export function ImportPage(p: ScreenProps) {
  const input = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState(0);
  const [file, setFile] = useState<{ name: string; csv: ContactCsv }>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(0);
  const contacts = () => p.go({ page: "contacts" });

  async function open(source: File) {
    setSelection((previous) => previous + 1);
    setReading(true);
    setFile(undefined);
    setSaved(0);
    setError("");
    try {
      if (source.size > 4 * 1024 * 1024) throw new Error("Split the CSV into files of up to 4 MB.");
      const bytes = await source.arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      setFile({ name: source.name, csv: parseContactCsv(text) });
    } catch (err) {
      setError(
        err instanceof TypeError
          ? "Save the file as UTF-8 CSV and try again."
          : err instanceof Error
            ? err.message
            : "Unable to read this file.",
      );
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="ac contact-import">
      <Button variant="link" size="sm" onClick={contacts}>
        <ArrowLeft />
        Contacts
      </Button>
      <header className="ac-row">
        <div>
          <h1>Import contacts</h1>
          <p>
            Add customers and suppliers to <strong>{p.books.company.name}</strong> from a BUSY or
            Tally CSV.
          </p>
        </div>
        <a
          className="ac-btn"
          download="raven-contacts.csv"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + template + "\r\n")}`}
        >
          <Download size={15} />
          Download template
        </a>
      </header>
      {saved > 0 && (
        <div className="ac-row ci-done" role="status">
          <span className="ac-tools">
            <CheckCircle2 size={16} />
            Imported {saved} {saved === 1 ? "contact" : "contacts"}.
          </span>
          <Button variant="outline" onClick={contacts}>
            View contacts
          </Button>
        </div>
      )}
      <section className="ac-row ci-source">
        <div className="ac-tools">
          <FileSpreadsheet size={22} />
          <div>
            <h2>{file?.name ?? "Choose a contact list"}</h2>
            <p>
              {file
                ? `${file.csv.rows.length} rows · ${file.csv.headers.length} columns`
                : `UTF-8 CSV · Up to ${maxContacts} contacts · 4 MB max`}
            </p>
          </div>
        </div>
        <input
          ref={input}
          hidden
          type="file"
          accept=".csv,text/csv"
          aria-label="Contact CSV"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void open(selected);
          }}
        />
        <Button
          variant={file ? "outline" : "default"}
          disabled={reading || p.busy}
          onClick={() => input.current?.click()}
        >
          <Upload />
          {reading ? "Reading…" : file ? "Replace file" : "Choose CSV"}
        </Button>
      </section>
      {error && <div role="alert">{error}</div>}
      {file ? (
        <Review
          key={selection}
          p={p}
          csv={file.csv}
          done={(count) => {
            setSaved(count);
            setFile(undefined);
          }}
        />
      ) : (
        <section className="ci-guide">
          <h2>Prepare your file</h2>
          <MigrationHelp />
          <p>
            Keep one contact per row. Start with these headers or match your own after choosing a
            file.
          </p>
          <code>{template}</code>
          <p>
            Use Customer, Supplier or Both. Raven also recognises Sundry Debtors and Sundry
            Creditors. If your file has no role column, choose one role for the batch.
          </p>
          <p>
            Only contact details are imported. Balances and transactions stay out of the books. The
            file is read locally and existing contacts are never overwritten.
          </p>
        </section>
      )}
    </div>
  );
}

function Review({
  p,
  csv,
  done,
}: {
  p: ScreenProps;
  csv: ContactCsv;
  done: (count: number) => void;
}) {
  const [mapping, setMapping] = useState(() => matchColumns(csv.headers));
  const [fallback, setFallback] = useState<Party["role"] | "">("");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState("");
  const { rows, error, parties } = useMemo(
    () => previewContacts(csv, mapping, fallback, p.books.parties),
    [csv, mapping, fallback, p.books.parties],
  );
  const columns = csv.headers.map((header, index) => ({
    index,
    header,
    key: header + "-" + index,
  }));
  const unused = csv.headers.filter((_, index) => !Object.values(mapping).includes(index));
  const needsRole = mapping.role < 0 || csv.rows.some((row) => !row.cells[mapping.role]);
  const attention = rows.filter((row) => row.issues.length || row.gstin.kind === "review");
  const filtered = issuesOnly && attention.length > 0;
  const count = `${rows.length} ${rows.length === 1 ? "contact" : "contacts"}`;
  async function save() {
    if (p.busy || !parties.length) return;
    try {
      await p.save({ type: "importParties", parties });
      done(parties.length);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not import contacts. Try again.");
      setConfirming(false);
    }
  }
  return (
    <>
      <section className="ci-map">
        <h2>Match columns</h2>
        <div className="ci-fields">
          {fields.map((field) => (
            <label key={field}>
              {labels[field]}
              {field === "name" && " *"}
              <ControlSelect
                value={mapping[field]}
                onChange={(e) => {
                  if (field === "role") setFallback("");
                  setMapping({ ...mapping, [field]: Number(e.target.value) });
                  setFailure("");
                }}
              >
                <option value={-1}>
                  {field === "name"
                    ? "Choose column"
                    : field === "role"
                      ? "Use one role"
                      : "Ignore"}
                </option>
                {columns.map(({ header, index, key }) => (
                  <option key={key} value={index}>
                    {index + 1} · {header || "Untitled"}
                  </option>
                ))}
              </ControlSelect>
            </label>
          ))}
          {needsRole && (
            <label>
              {mapping.role < 0 ? "Role for all contacts *" : "Role for blank cells"}
              <ControlSelect
                value={fallback}
                onChange={(e) => {
                  setFallback(e.target.value as Party["role"] | "");
                  setFailure("");
                }}
              >
                <option value="">Choose role</option>
                <option value="customer">Customer</option>
                <option value="supplier">Supplier</option>
                <option value="both">Both</option>
              </ControlSelect>
            </label>
          )}
        </div>
        {mapping.role >= 0 && (
          <p>Sundry Debtors become customers. Sundry Creditors become suppliers.</p>
        )}
        {unused.length > 0 && (
          <p>Excluded columns · {unused.map((name) => name || "Untitled").join(", ")}</p>
        )}
      </section>
      <div className="ac-row">
        <h2>Preview</h2>
        <div className="ac-tabs">
          <button aria-pressed={!filtered} onClick={() => setIssuesOnly(false)}>
            All rows ({rows.length})
          </button>
          <button
            aria-pressed={filtered}
            disabled={!attention.length}
            onClick={() => setIssuesOnly(true)}
          >
            Needs attention ({attention.length})
          </button>
        </div>
      </div>
      {mapping.taxId >= 0 && <p>GSTIN checks run offline. Registration status is unchecked.</p>}
      <div className="ac-grid" tabIndex={0} role="region" aria-label="Contact preview">
        <table>
          <thead>
            <tr>
              <th>Line</th>
              <th>Check</th>
              {fields.map((key) => (
                <th key={key}>{labels[key]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(filtered ? attention : rows).map((row) => (
              <tr key={row.line}>
                <td>{row.line}</td>
                <td>
                  {row.issues.length > 0 && (
                    <span className="ci-issue">{row.issues.join(" · ")}</span>
                  )}
                  {row.gstin.kind === "review" && (
                    <span className="block min-w-40 text-[#f5cc62]">{row.gstin.message}</span>
                  )}
                  {row.gstin.kind === "standard" && (
                    <span className="block min-w-40 text-muted-foreground">
                      {row.gstin.message}
                    </span>
                  )}
                  {!row.issues.length && row.gstin.kind === "empty" && (
                    <span className="ci-ready">Ready</span>
                  )}
                </td>
                {fields.map((key) => (
                  <td key={key}>
                    {row[key] || "—"}
                    {key === "taxId" && row.gstin.state && (
                      <small className="block text-muted-foreground">{row.gstin.state}</small>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="ac-row">
        <p role={error || failure ? "alert" : "status"}>{error || failure || "Ready to import."}</p>
        <Button disabled={!parties.length || p.busy} onClick={() => setConfirming(true)}>
          Import {count}
        </Button>
      </footer>
      {confirming && (
        <Modal
          title={`Import ${count}?`}
          close={() => {
            if (!p.busy) setConfirming(false);
          }}
        >
          <p className="break-words">
            Add all {rows.length} to <strong>{p.books.company.name}</strong> in one batch. If any
            row fails, Raven saves none of them.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={p.busy} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={p.busy || !parties.length} onClick={save}>
              {p.busy ? "Importing…" : "Confirm import"}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
