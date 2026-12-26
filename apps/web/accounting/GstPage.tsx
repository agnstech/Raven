import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Download,
  FileSearch,
  Search,
  TriangleAlert,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { displayDate, today, type ScreenProps } from "./books.ts";
import { ControlSelect } from "./ControlSelect";
import { formatPaise as amount } from "./financialStatements.ts";
import { checks, filterGst, gstCsv, gstReport, type GstRow } from "./gst.ts";
import "./accounts.css";
import "./gst.css";

type Report = ReturnType<typeof gstReport>;
type Go = ScreenProps["go"];

function download(rows: GstRow[], month: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([gstCsv(rows)], { type: "text/csv;charset=utf-8" }));
  link.download = "gst-workpaper-" + (month || "all-periods") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function Split({ data }: { data: Pick<GstRow, "cgst" | "sgst" | "igst" | "unallocated"> }) {
  return (
    <dl className="gst-split">
      <div>
        <dt>CGST</dt>
        <dd>{amount(data.cgst)}</dd>
      </div>
      <div>
        <dt>SGST</dt>
        <dd>{amount(data.sgst)}</dd>
      </div>
      <div>
        <dt>IGST</dt>
        <dd>{amount(data.igst)}</dd>
      </div>
      {data.unallocated !== 0n && (
        <div className="gst-warning">
          <dt>Unallocated</dt>
          <dd>{amount(data.unallocated)}</dd>
        </div>
      )}
    </dl>
  );
}

function Summary({ data, sales, go }: { data: Report["sale"]; sales: boolean; go: Go }) {
  const base = data.subtotal - data.ledgerBase;
  const tax = data.tax - data.ledgerTax;
  const issued = data.count - data.notes;
  return (
    <section className="gst-summary">
      <div className="ac-row">
        <h2>{sales ? "Sales · Output tax" : "Purchases · Input tax"}</h2>
        <small>
          {issued} {sales ? "invoice" : "bill"}
          {issued === 1 ? "" : "s"} · {data.notes} {sales ? "credit" : "debit"}{" "}
          {data.notes === 1 ? "note" : "notes"}
        </small>
      </div>
      <div className="ac-row">
        <strong>{amount(data.tax)}</strong>
        <small>Pre-tax {amount(data.subtotal)}</small>
      </div>
      <Split data={data} />
      {base !== 0n || tax !== 0n ? (
        <button className="gst-warning gst-match" onClick={() => go({ page: "ledger" })}>
          <TriangleAlert size={14} /> Difference from ledger · Pre-tax {amount(base)} · Tax{" "}
          {amount(tax)} <ArrowUpRight size={14} />
        </button>
      ) : data.count > 0 ? (
        <span className="gst-match">
          <Check size={14} /> Pre-tax and tax match ledger
        </span>
      ) : (
        <small>No activity in this period</small>
      )}
    </section>
  );
}

function Readiness({ rows }: { rows: GstRow[] }) {
  const outward = rows.filter((r) => r.invoice.kind === "sale");
  const missingAddress = outward.filter((r) => r.flags.some((f) => f.check === "Address")).length;
  return (
    <details className="gst-help">
      <summary>
        <ChevronRight size={16} />
        <FileSearch size={16} /> IRP data readiness <small>What to verify before e-invoicing</small>
      </summary>
      <div>
        <p>
          <b>Period check</b> · {missingAddress} of {outward.length} sales documents lack a seller
          or buyer address. Select Address in the checks filter to inspect them.
        </p>
        <p>
          <b>For outward documents</b> · Confirm applicability separately. Check seller and buyer
          GSTINs, legal names and addresses, document type, number and date, place of supply, HSN /
          SAC, rates and amounts against the originals.
        </p>
        <p>
          <b>Additional IRP fields</b> · Raven stores free-text addresses and place of supply.
          Verify structured locations, PINs, state codes, supply type and the goods or services
          indicator separately. These checks cannot establish IRP acceptance.
        </p>
        <p>
          Raven’s purchase debit notes reduce purchases. Keep them separate from supplier-issued
          outward notes. Input tax here is the recorded amount only. Credit eligibility is not
          assessed.
        </p>
        <p>Sources · GST Portal GSTR-1 guide and IRIS IRP notified e-invoice schema.</p>
      </div>
    </details>
  );
}

function Detail({ row, go }: { row: GstRow; go: Go }) {
  const { invoice, note, doc } = row;
  const sign = note ? -1 : 1;
  return (
    <div className="gst-detail">
      <div className="ac-row">
        <h2>
          {row.type} · <bdi>{doc.number}</bdi>
        </h2>
        <div className="ac-tools">
          {note && (
            <Button size="sm" variant="outline" onClick={() => go({ page: "notes", id: note.id })}>
              Open note <ArrowUpRight />
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => go({ page: "invoice", id: invoice.id })}
          >
            {note ? "Original" : "Open"} <bdi>{invoice.number}</bdi> <ArrowUpRight />
          </Button>
        </div>
      </div>
      {row.flags.length > 0 && (
        <ul>
          {row.flags.map((f) => (
            <li key={f.message}>
              <TriangleAlert size={14} />
              {f.message}
            </li>
          ))}
        </ul>
      )}
      <dl className="gst-meta">
        <div>
          <dt>Document date</dt>
          <dd>{displayDate(doc.date)}</dd>
        </div>
        <div>
          <dt>Posted</dt>
          <dd>{row.posted ? displayDate(row.date) : "Missing"}</dd>
        </div>
        <div>
          <dt>Reference</dt>
          <dd>
            <bdi>{invoice.reference || "—"}</bdi>
          </dd>
        </div>
        <div>
          <dt>Place of supply · {row.mode}</dt>
          <dd>
            <bdi>{row.place || "Missing"}</bdi>
          </dd>
        </div>
        {[invoice.company, invoice.party].map((party, i) => (
          <div key={party.id}>
            <dt>{i === 0 ? "Company" : invoice.kind === "sale" ? "Customer" : "Supplier"}</dt>
            <dd>
              <bdi>{party.name}</bdi> · <bdi>{party.taxId || "No GSTIN"}</bdi>
              <p>
                <bdi>{party.address || "No address"}</bdi>
              </p>
            </dd>
          </div>
        ))}
      </dl>
      <table aria-label="Document lines">
        <thead>
          <tr>
            <th>Item</th>
            <th>HSN / SAC</th>
            <th>Qty</th>
            <th>GST %</th>
            <th>Pre-tax</th>
            <th>Tax</th>
          </tr>
        </thead>
        <tbody>
          {row.lines.map((l) => (
            <tr key={l.index}>
              <td>
                <bdi>{l.item?.description || "Missing item"}</bdi>
              </td>
              <td>
                <bdi>{l.item?.hsn || "—"}</bdi>
              </td>
              <td>{l.quantity}</td>
              <td>{l.item ? l.item.taxBps / 100 + "%" : "—"}</td>
              <td>{l.subtotal == null ? "—" : amount(sign * l.subtotal)}</td>
              <td>{l.tax == null ? "—" : amount(sign * l.tax)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ac-row">
        <Split data={row} />
        <b>Total incl. tax {amount(row.total)}</b>
      </div>
    </div>
  );
}

function Register({ rows, go }: { rows: GstRow[]; go: Go }) {
  const [limit, setLimit] = useState(50);
  const [open, setOpen] = useState("");
  return (
    <div className="gst-register">
      <div className="gst-columns gst-head" aria-hidden="true">
        <span>Document</span>
        <span>Party</span>
        <span className="gst-mode">Supply</span>
        <span className="gst-base">Pre-tax</span>
        <span>Tax</span>
        <span>Checks</span>
      </div>
      {rows.slice(0, limit).map((r) => (
        <div key={r.doc.id} className="gst-record">
          <button
            className="gst-columns"
            aria-expanded={open === r.doc.id}
            onClick={() => setOpen(open === r.doc.id ? "" : r.doc.id)}
          >
            <span>
              <bdi>{r.doc.number}</bdi>
              <small>
                {r.type} · {displayDate(r.date)}
                {!r.posted && " *"}
              </small>
            </span>
            <span>
              <bdi>{r.invoice.party.name}</bdi>
              <small>{r.invoice.party.taxId || "No GSTIN"}</small>
            </span>
            <span className="gst-mode">
              {r.mode}
              <small>
                <bdi>{r.place || "Missing place"}</bdi>
              </small>
            </span>
            <span className="gst-base">{amount(r.subtotal)}</span>
            <span>{amount(r.tax)}</span>
            <span>
              {r.flags.length ? (
                <span className="gst-flag">
                  {r.flags.length} {r.flags.length === 1 ? "flag" : "flags"}
                </span>
              ) : (
                "—"
              )}
            </span>
            <ChevronRight size={15} />
          </button>
          {open === r.doc.id && <Detail row={r} go={go} />}
        </div>
      ))}
      {rows.length > limit && (
        <div className="gst-more">
          <Button size="sm" variant="outline" onClick={() => setLimit(limit + 50)}>
            Show more · {rows.length - limit} remaining
          </Button>
        </div>
      )}
    </div>
  );
}

function Documents({ report, go, month }: { report: Report; go: Go; month: string }) {
  const [search, setSearch] = useState("");
  const [side, setSide] = useState("");
  const [check, setCheck] = useState("");
  const subset = useMemo(() => filterGst(report.rows, side, "", search), [report, side, search]);
  const count = (key: string) =>
    subset.filter((r) => r.flags.some((f) => key === "any" || f.check === key)).length;
  const rows = check ? filterGst(subset, "", check, "") : subset;
  return (
    <>
      <header className="ac-row">
        <h2>
          Documents{" "}
          <small aria-live="polite">
            · {rows.length} of {report.rows.length}
          </small>
        </h2>
        <Button variant="outline" disabled={!rows.length} onClick={() => download(rows, month)}>
          <Download /> Export {rows.length} to CSV
        </Button>
      </header>
      <div className="gst-filters">
        <div className="ac-tabs" role="group" aria-label="Register">
          {["", "sale", "purchase"].map((value) => (
            <button key={value} aria-pressed={side === value} onClick={() => setSide(value)}>
              {value === "sale" ? "Sales" : value === "purchase" ? "Purchases" : "All"}
            </button>
          ))}
        </div>
        <label className="ac-search">
          <Search size={15} />
          <Input
            unstyled
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Number, party, GSTIN, HSN"
            aria-label="Search GST documents"
          />
        </label>
        <ControlSelect
          aria-label="Review checks"
          value={check}
          onChange={(e) => setCheck(e.target.value)}
        >
          <option value="">All checks</option>
          <option value="any">Flagged ({count("any")})</option>
          {checks.map((key) => (
            <option key={key} value={key}>
              {key} ({count(key)})
            </option>
          ))}
        </ControlSelect>
      </div>
      {rows.length ? (
        <Register rows={rows} go={go} />
      ) : (
        <div className="ac-empty">
          <h2>No documents match</h2>
          <Button
            variant="outline"
            onClick={() => {
              setSearch("");
              setSide("");
              setCheck("");
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
      <small>
        CSV includes all matching documents. Period totals above stay fixed. Open a row to check its
        saved details and tax split.
      </small>
    </>
  );
}

export function GstPage({ books, go }: ScreenProps) {
  const current = today().slice(0, 7);
  const [month, setMonth] = useState(current);
  const report = useMemo(() => gstReport(books, month), [books, month]);
  const months = [...new Set([current, ...report.months, ...(month ? [month] : [])])]
    .sort()
    .reverse();
  const flagged = report.rows.filter((r) => r.flags.length).length;
  return (
    <div className="ac gst">
      <header className="ac-row">
        <div>
          <h1>GST review</h1>
          <small>India · Local workpaper by posting month</small>
        </div>
        <div className="ac-tools">
          <ControlSelect
            aria-label="Posting month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          >
            <option value="">All periods</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", {
                  month: "long",
                  year: "numeric",
                })}
              </option>
            ))}
          </ControlSelect>
        </div>
      </header>
      <div className="gst-summaries">
        <Summary sales data={report.sale} go={go} />
        <Summary sales={false} data={report.purchase} go={go} />
      </div>
      <div className="ac-row">
        <small>Issued documents less active returns · {report.rows.length} documents</small>
        <span className={flagged ? "gst-warning" : ""}>{flagged} flagged for review</span>
      </div>
      {report.rows.some((r) => !r.posted) && (
        <p className="gst-warning">
          * Missing postings use the document date. Check these rows against the ledger.
        </p>
      )}
      <Readiness rows={report.rows} />
      {report.rows.length ? (
        <Documents key={month} report={report} month={month} go={go} />
      ) : (
        <section className="ac-empty">
          <h2>No issued documents or active notes</h2>
          {month && report.months.length ? (
            <Button variant="outline" onClick={() => setMonth("")}>
              View all periods
            </Button>
          ) : (
            <small>Issued sales, purchase bills and their active returns will appear here.</small>
          )}
        </section>
      )}
      <small>
        Raven uses saved tax amounts and document tax modes. Local splits assign any spare paise to
        SGST. Review only · No filing, IRN generation or transmission.
      </small>
    </div>
  );
}
