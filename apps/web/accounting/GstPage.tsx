import { FilingTracker } from "./FilingTracker";
import { filingKey, categories, categoryCsv } from "./gstDashboard.ts";
import { gstr1Preparation } from "./gstr1Preparation.ts";
import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Download,
  Info,
  Search,
  TriangleAlert,
} from "lucide-react";
import { Button, InlineButton } from "~/components/ui/button";
import { ReviewFlag } from "./ReviewFlag";
import { Input } from "~/components/ui/input";
import { displayDate, today, type ScreenProps } from "./books.ts";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { PagedRegister } from "./PagedRegister";
import { formatPaise as amount } from "./financialStatements.ts";
import {
  checks,
  filterGst,
  gstAdvanceCsv,
  gstCheckCounts,
  gstCsv,
  gstReport,
  type GstRow,
} from "./gst.ts";
import {
  portalPaise,
  sectionEntries,
  codeSources,
  hsnCsv,
  gstGuides,
  gstWorkpapers,
  gstr1Csv,
  gstr3bCsv,
} from "./gstWorkpapers.ts";
import "./accounts.css";
import "./gst.css";

type Report = ReturnType<typeof gstReport>;
type Go = ScreenProps["go"];

function download(csv: string, month: string, name = "gst", json = false) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([csv], { type: json ? "application/json" : "text/csv;charset=utf-8" }),
  );
  link.download = name + "-workpaper-" + (month || "all-periods") + (json ? ".json" : ".csv");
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
        <small>No documents in this period</small>
      )}
    </section>
  );
}

function GstGuide({ view }: { view: "Register" | Form | "Advances" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Info /> More info
      </Button>
      {open && (
        <Modal wide title={"GST review · " + view} close={() => setOpen(false)}>
          <div className="gst-guide">
            <p>
              Raven uses saved tax amounts and document tax modes. Local invoices assign any spare
              paise to SGST. Returns use the saved split when available. This review runs locally
              and does not submit anything to the GST portal.
            </p>
            {view === "Register" ? (
              <>
                <p>
                  Choose a check to see the affected documents. A document can appear under several
                  checks. CSV includes all matching documents. Period totals stay fixed. GSTR-2B
                  uses the statement month and e-way bills use the invoice month.
                </p>
                <b>IRP data readiness</b>
                <p>
                  <b>For outward documents</b> · Confirm applicability separately. Check seller and
                  buyer GSTINs, legal names and addresses, document type, number and date, place of
                  supply, HSN / SAC, rates and amounts against the originals.
                </p>
                <p>
                  <b>Additional IRP fields</b> · Raven stores free-text addresses and place of
                  supply. Verify structured locations, PINs, state codes, supply type and the goods
                  or services indicator separately. These checks cannot establish IRP acceptance.
                </p>
                <p>
                  Raven’s purchase debit notes reduce purchases. Keep them separate from
                  supplier-issued outward notes. Input tax here is the recorded amount only. Credit
                  eligibility is not assessed.
                </p>
                <p>Sources · GST Portal GSTR-1 guide and IRIS IRP notified e-invoice schema.</p>
              </>
            ) : view === "Advances" ? (
              <>
                <p>
                  Classify customer advances as goods or services. For services, check same-period
                  invoices and refunds before reviewing GSTR-1 table 11A. Match applications to
                  earlier declarations and invoices for 11B. Verify place of supply and rate
                  manually.
                </p>
                <p>
                  Reversed movements are removed from their original dates. This workpaper shows
                  gross book amounts only. It leaves GST totals unchanged and calculates no tax or
                  input credit.
                </p>
              </>
            ) : (
              <>
                <p>
                  {view === "GSTR-1"
                    ? "Select a section to see its documents. Expand an HSN and rate to see matching lines grouped by invoice or credit note. Export HSN CSV includes every visible code group across pages. The GSTR-1 CSV lists each candidate line and each held document once."
                    : "Check GSTR-2B separately for input tax review."}
                </p>
                <p>
                  Verify registration, place of supply, note treatment, reverse charge, exports and
                  other special cases separately. Raven does not check GSTIN status, calculate
                  eligible credit or tax payable, or produce upload files.
                </p>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function Detail({ row, go, issues }: { row: GstRow; go: Go; issues: string[] }) {
  const { invoice, note, doc } = row;
  const sign = note ? -1 : 1;
  return (
    <div className="gst-detail">
      <div className="ac-row">
        <h2>
          {row.type} · <bdi>{doc.number}</bdi>
        </h2>
        <div className="ac-tools">
          {!note && invoice.kind === "sale" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                go({ page: "portal", invoiceId: invoice.id, month: invoice.date.slice(0, 7) })
              }
            >
              E-invoice &amp; e-way bills <ArrowUpRight />
            </Button>
          )}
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
      {issues.length > 0 && (
        <ul>
          {issues.map((issue) => (
            <li key={issue}>
              <TriangleAlert size={14} />
              {issue}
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
        {invoice.kind === "sale" &&
          invoice.shipTo?.trim() &&
          invoice.shipTo.trim() !== invoice.party.address.trim() && (
            <div>
              <dt>Ship to</dt>
              <dd>
                <bdi>{invoice.shipTo}</bdi>
              </dd>
            </div>
          )}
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

function ColumnHead() {
  return (
    <div className="gst-line gst-head" aria-hidden="true">
      <div className="gst-columns">
        <span>Document</span>
        <span>Party</span>
        <span className="gst-mode">Supply</span>
        <span className="gst-base">Pre-tax</span>
        <span>Tax</span>
      </div>
      <span className="gst-check-cell">Checks</span>
    </div>
  );
}

function DocumentRow({
  row,
  issues,
  go,
  expanded,
  toggle,
}: {
  row: GstRow;
  issues: string[];
  go: Go;
  expanded: boolean;
  toggle: () => void;
}) {
  const { doc, invoice } = row;
  const reasons = [...new Set(issues)];
  const count = reasons.length;
  return (
    <div className="gst-record">
      <div className="gst-line">
        <button className="gst-columns" aria-expanded={expanded} onClick={toggle}>
          <span className="gst-number">
            <ChevronRight size={14} />
            <span className="min-w-0">
              <bdi>{doc.number}</bdi>
              <small>
                {row.type} · {displayDate(row.date)}
                {!row.posted && " *"}
              </small>
            </span>
          </span>
          <span>
            <bdi>{invoice.party.name}</bdi>
            <small>{invoice.party.taxId || "No GSTIN"}</small>
          </span>
          <span className="gst-mode">
            {row.mode}
            <small>
              <bdi>{row.place || "Missing place"}</bdi>
            </small>
          </span>
          <span className="gst-base">{amount(row.subtotal)}</span>
          <span>{amount(row.tax)}</span>
        </button>
        <span className="gst-check-cell">
          {count ? (
            <ReviewFlag label={doc.number} reasons={reasons} expanded={expanded} toggle={toggle} />
          ) : (
            "—"
          )}
        </span>
      </div>
      {expanded && <Detail row={row} go={go} issues={reasons} />}
    </div>
  );
}

function Register({ rows, go }: { rows: GstRow[]; go: Go }) {
  const [limit, setLimit] = useState(50);
  const [open, setOpen] = useState("");
  return (
    <div className="gst-register">
      <ColumnHead />
      {rows.slice(0, limit).map((row) => (
        <DocumentRow
          key={row.doc.id}
          row={row}
          go={go}
          issues={row.flags.map((flag) => flag.message)}
          expanded={open === row.doc.id}
          toggle={() => setOpen(open === row.doc.id ? "" : row.doc.id)}
        />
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

function Documents({
  report,
  go,
  month,
  check,
  setCheck,
}: {
  report: Report;
  go: Go;
  month: string;
  check: string;
  setCheck: (value: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [side, setSide] = useState("");
  const subset = useMemo(() => filterGst(report.rows, side, "", search), [report, side, search]);
  const counts = useMemo(() => gstCheckCounts(subset), [subset]);
  const rows = check ? filterGst(subset, "", check, "") : subset;
  return (
    <>
      <header className="ac-row">
        <h2>
          Documents{" "}
          <small aria-live="polite">
            · {rows.length}
            {rows.length !== report.rows.length && " of " + report.rows.length}
            {!counts.size && rows.length > 0 && " · No register flags"}
          </small>
        </h2>
        <Button
          variant="outline"
          disabled={!rows.length}
          onClick={() => download(gstCsv(rows), month)}
        >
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
        <ControlSelect
          aria-label="Review checks"
          value={check}
          onChange={(e) => setCheck(e.target.value)}
        >
          <option value="">All checks</option>
          {(["any", ...checks] as const).map((key) => (
            <option key={key} value={key} disabled={!counts.get(key) && check !== key}>
              {key === "any" ? "Flagged" : key} ({counts.get(key) ?? 0})
            </option>
          ))}
        </ControlSelect>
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
        {(search || side || check) && (
          <InlineButton
            onClick={() => {
              setSearch("");
              setSide("");
              setCheck("");
            }}
          >
            Clear filters
          </InlineButton>
        )}
      </div>
      {rows.length ? (
        <Register rows={rows} go={go} />
      ) : (
        <div className="ac-empty">
          <h2>No documents match</h2>
          <small>Clear filters or choose another check.</small>
        </div>
      )}
    </>
  );
}

type Form = keyof typeof gstGuides;

function AdvanceGroup({ group, go }: { group: Report["advances"][number]; go: Go }) {
  if (!group.rows.length)
    return <small>No {group.side.toLowerCase()} advance movements this month.</small>;
  return (
    <PagedRegister label={group.side + " advance pages"} rows={group.rows}>
      {(visible) => (
        <section className="ac-grid gst-paper" tabIndex={0}>
          <div className="ac-row gst-held">
            <h2>
              {group.side} advances · {group.rows.length}
            </h2>
            <small>
              {group.funding} {amount(group.funded)} · Refunded {amount(group.refunded)} · Applied{" "}
              {amount(group.applied)}
            </small>
          </div>
          <table aria-label={group.side + " advance movements"}>
            <thead>
              <tr>
                <th>Movement</th>
                <th>{group.side}</th>
                <th>Original advance</th>
                <th>Invoice or bill</th>
                <th className="ac-num">Book amount</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ advance, movement, party, invoice, label }) => (
                <tr key={movement.id}>
                  <td>
                    <div className="ac-source">
                      <span>
                        {label}
                        {"method" in movement && " · " + movement.method}
                      </span>
                      <small>{displayDate(movement.date)}</small>
                      {"type" in movement && movement.reference && <bdi>{movement.reference}</bdi>}
                    </div>
                  </td>
                  <td>
                    {party ? (
                      <InlineButton onClick={() => go({ page: "party", id: party.id })}>
                        <bdi>{party.name}</bdi>
                      </InlineButton>
                    ) : (
                      <bdi>{advance.partyId}</bdi>
                    )}
                  </td>
                  <td>
                    <div className="ac-source">
                      <InlineButton onClick={() => go({ page: "advances", id: advance.id })}>
                        {displayDate(advance.date)} <ArrowUpRight size={14} />
                      </InlineButton>
                      <small>
                        <bdi>{advance.reference || "No reference"}</bdi>
                      </small>
                    </div>
                  </td>
                  <td>
                    {invoice ? (
                      <div className="ac-source">
                        <InlineButton onClick={() => go({ page: "invoice", id: invoice.id })}>
                          <bdi>{invoice.number}</bdi> <ArrowUpRight size={14} />
                        </InlineButton>
                        <small>{displayDate(invoice.date)}</small>
                      </div>
                    ) : "invoiceId" in movement ? (
                      <span className="gst-warning">
                        <TriangleAlert size={15} aria-hidden /> Missing document
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="ac-num">{amount(movement.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </PagedRegister>
  );
}

function AdvanceWorkpaper({ report, gstin, go }: { report: Report; gstin: string; go: Go }) {
  return (
    <>
      <header className="ac-row">
        <div>
          <h2>Advance movements</h2>
          <small>
            {report.month} · {gstin || "Missing company GSTIN"} · Review only
          </small>
        </div>
        <Button
          variant="outline"
          disabled={!report.advances.some((group) => group.rows.length)}
          onClick={() => download(gstAdvanceCsv(report, gstin), report.month, "gst-advances")}
        >
          <Download /> Export advances CSV
        </Button>
      </header>
      <small>
        Gross book amounts only · GST totals unchanged · No tax or input credit calculated
      </small>
      {report.advances.map((group) => (
        <AdvanceGroup key={group.side} group={group} go={go} />
      ))}
      <div className="ac-row">
        <a className="ac-link" href={gstGuides["GSTR-1"]} target="_blank" rel="noreferrer">
          GST Portal guide · Tables 11A and 11B <ArrowUpRight size={14} />
        </a>
        <Button size="sm" variant="outline" onClick={() => go({ page: "advances" })}>
          Open advances <ArrowUpRight />
        </Button>
      </div>
    </>
  );
}

type Papers = ReturnType<typeof gstWorkpapers>;

function CodeReview({ papers, go }: { papers: Papers; go: Go }) {
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(25);
  const [sourceLimit, setSourceLimit] = useState(25);
  const [key, setKey] = useState("");
  const codes = filter
    ? papers.breakdown.filter((code) => code.hsn.length === 4)
    : papers.breakdown;
  const selected = codes.find((code) => code.hsn + "/" + code.rate === key);
  const sources = useMemo(
    () => (selected ? codeSources(papers, selected) : []),
    [papers, selected],
  );
  return (
    <section className="gst-codes">
      <header className="ac-row">
        <div>
          <h2>HSN / SAC by rate</h2>
          <small>
            {codes.length} {codes.length === 1 ? "group" : "groups"} · B2B candidates net of credit
            notes
          </small>
        </div>
        <div className="ac-tools">
          <ControlSelect
            aria-label="HSN code length"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setLimit(25);
              setKey("");
            }}
          >
            <option value="">All codes</option>
            <option value="4">Four-digit codes</option>
          </ControlSelect>
          <Button
            variant="outline"
            size="sm"
            disabled={!codes.length}
            onClick={() =>
              download(hsnCsv(papers, codes), papers.month, filter ? "hsn-4-digit" : "hsn")
            }
          >
            <Download /> Export HSN CSV
          </Button>
        </div>
      </header>
      {filter && (
        <small>
          Check the required code length against the previous financial year’s aggregate turnover.{" "}
          <a
            className="ac-link"
            href="https://tutorial.gst.gov.in/downloads/news/updated_advisory_hsn_table12_25042025.pdf"
            target="_blank"
            rel="noreferrer"
          >
            GST Portal guidance <ArrowUpRight size={13} />
          </a>
        </small>
      )}
      {codes.length ? (
        <div className="ac-grid gst-paper" tabIndex={0}>
          <table aria-label="Net B2B candidates by HSN and rate">
            <thead>
              <tr>
                <th>HSN / SAC</th>
                <th className="ac-num">Rate</th>
                <th className="ac-num">Pre-tax</th>
                <th className="ac-num">GST</th>
              </tr>
            </thead>
            {codes.slice(0, limit).map((code) => {
              const id = code.hsn + "/" + code.rate;
              return (
                <tbody key={id}>
                  <tr data-selected={selected === code || undefined}>
                    <td>
                      <button
                        className="gst-drill"
                        aria-expanded={selected === code}
                        aria-label={code.hsn + " at " + code.rate / 100 + "%"}
                        onClick={() => {
                          setKey(key === id ? "" : id);
                          setSourceLimit(25);
                        }}
                      >
                        <ChevronRight size={14} aria-hidden />
                        {code.hsn}
                      </button>
                    </td>
                    <td className="ac-num">{code.rate / 100}%</td>
                    <td className="ac-num">{amount(code.subtotal)}</td>
                    <td className="ac-num">{amount(code.tax)}</td>
                  </tr>
                  {selected === code && (
                    <>
                      <tr className="gst-source">
                        <td colSpan={4}>
                          <small>
                            {sources.length} {sources.length === 1 ? "document" : "documents"} ·
                            Amounts include only matching lines
                          </small>
                        </td>
                      </tr>
                      {sources.slice(0, sourceLimit).map(({ row, subtotal, tax, count }) => (
                        <tr key={row.doc.id} className="gst-source">
                          <td>
                            <InlineButton
                              onClick={() =>
                                go(
                                  row.note
                                    ? { page: "notes", id: row.note.id }
                                    : { page: "invoice", id: row.invoice.id },
                                )
                              }
                            >
                              <bdi>{row.doc.number}</bdi>
                              <ArrowUpRight size={13} />
                            </InlineButton>
                            <small>
                              {displayDate(row.doc.date)} · <bdi>{row.invoice.party.name}</bdi>
                            </small>
                          </td>
                          <td className="ac-num">
                            {count} {count === 1 ? "line" : "lines"}
                          </td>
                          <td className="ac-num">{amount(subtotal)}</td>
                          <td className="ac-num">{amount(tax)}</td>
                        </tr>
                      ))}
                      {sources.length > sourceLimit && (
                        <tr>
                          <td colSpan={4}>
                            <InlineButton onClick={() => setSourceLimit(sourceLimit + 25)}>
                              Show more documents
                            </InlineButton>
                          </td>
                        </tr>
                      )}
                    </>
                  )}
                </tbody>
              );
            })}
          </table>
          {codes.length > limit && (
            <div className="gst-more">
              <Button variant="outline" onClick={() => setLimit(limit + 25)}>
                Show more codes
              </Button>
            </div>
          )}
        </div>
      ) : (
        <small>No four-digit codes in these B2B candidates.</small>
      )}
    </section>
  );
}

function Preparation({ papers, report, go }: { papers: Papers; report: Report; go: Go }) {
  const { draft, blockers, held } = useMemo(
    () => gstr1Preparation(papers, report.advances),
    [papers, report],
  );
  const [open, setOpen] = useState("");
  function downloadDraft() {
    if (
      !draft ||
      !window.confirm(
        "Confirm all included documents are regular domestic B2B forward-charge supplies or related credit notes, without cess, SEZ, deemed exports, e-commerce or amendments. Cancel if unsure.",
      )
    )
      return;
    download(JSON.stringify(draft, null, 2), papers.month, "gstr1-preparation", true);
  }
  return (
    <section className="gst-preflight" aria-label="GSTR-1 preflight">
      <header className="ac-row">
        <h3>JSON preflight � {draft ? "Review scope" : "Export blocked"}</h3>
        <Button variant="outline" disabled={!draft} onClick={downloadDraft}>
          <Download /> Export preparation JSON
        </Button>
      </header>
      <p>
        Domestic B2B invoices and registered credit notes only. Mixed rates require an unambiguous
        tax split. Preparation file only. Portal schema unverified. Do not upload.
      </p>
      <p>
        Complete Table 12 (HSN by recipient type) and Table 13 (documents issued) separately. Check
        other supplies and generate filing JSON with the{" "}
        <a
          className="ac-link"
          href="https://tutorial.gst.gov.in/downloads/invoiceuploadofflineutility.pdf"
          target="_blank"
          rel="noreferrer"
        >
          GST Returns Offline Tool
        </a>
        .
      </p>
      {blockers.map((issue) => (
        <p key={issue} className="gst-warning">
          {issue}
        </p>
      ))}
      {held.length > 0 && (
        <details>
          <summary>{held.length} blocked documents � Review reasons and source lines</summary>
          <PagedRegister label="Preflight documents" rows={held}>
            {(visible) => (
              <>
                <ColumnHead />
                {visible.map(({ row, reasons }) => (
                  <DocumentRow
                    key={row.doc.id}
                    row={row}
                    go={go}
                    issues={reasons}
                    expanded={open === row.doc.id}
                    toggle={() => setOpen(open === row.doc.id ? "" : row.doc.id)}
                  />
                ))}
              </>
            )}
          </PagedRegister>
        </details>
      )}
    </section>
  );
}

function TaxComparison({ papers }: { papers: Papers }) {
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <section className="gst-preflight">
      <h3>GSTR-3B reconciliation · {papers.month}</h3>
      <p>
        Enter comparable portal amounts in INR. Blank means unknown. Entries stay here until you
        leave this workpaper and are excluded from CSV.
      </p>
      <div className="ac-grid">
        <table aria-label="Portal reconciliation">
          <thead>
            <tr>
              <th>Scope</th>
              <th>Book candidates</th>
              <th>Portal INR</th>
              <th>Books less portal</th>
            </tr>
          </thead>
          <tbody>
            {["3.1(a) output liability", "4(A)(5) other ITC"].map((label, index) => {
              const key = String(index),
                raw = values[key] ?? "";
              const portal = portalPaise(raw);
              const book = papers.gstr3b[index]!.tax;
              return (
                <tr key={key}>
                  <td>{label}</td>
                  <td>{amount(book)}</td>
                  <td>
                    <Input
                      aria-label={label + " portal INR"}
                      value={raw}
                      inputMode="decimal"
                      onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                    />
                  </td>
                  <td>
                    {portal === null ? (raw ? "Check amount" : "Unknown") : amount(book - portal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="gst-warning">
        Partial comparison across tax heads. Held documents are excluded. Purchase GST is
        unverified. Check GSTR-2B, receipt, eligibility, blocked credits and Table 4(B) reversals
        before claiming ITC. Check advances, reverse charge, cess and other supplies separately. Net
        ITC and cash payable remain unknown.
      </p>
    </section>
  );
}

function Workpaper({
  report,
  gstin,
  form,
  go,
}: {
  report: Report;
  gstin: string;
  form: Form;
  go: Go;
}) {
  const papers = useMemo(() => gstWorkpapers(report, gstin), [report, gstin]);
  const [limit, setLimit] = useState(25);
  const [selected, setSelected] = useState("");
  const [open, setOpen] = useState("");
  const salesOnly = form === "GSTR-1";
  const groups = salesOnly ? papers.gstr1 : papers.gstr3b;
  const held = salesOnly
    ? papers.held.filter(({ row }) => row.invoice.kind === "sale")
    : papers.held;
  const exportCsv = salesOnly ? gstr1Csv : gstr3bCsv;
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const section = groups.find((group) => group.label === selected && group.count);
  const scope = section ? sectionEntries(papers, section) : held;
  const reasonCounts = new Map<string, number>();
  for (const entry of scope) {
    for (const issue of new Set(entry.reasons)) {
      reasonCounts.set(issue, (reasonCounts.get(issue) ?? 0) + 1);
    }
  }
  const activeReason = reasonCounts.has(reason) ? reason : "";
  const matches = scope.filter(
    ({ row, reasons }) =>
      (!activeReason || reasons.includes(activeReason)) &&
      (!search || filterGst([row], "", "", search).length > 0),
  );
  function selectSection(label: string) {
    setSelected(selected === label ? "" : label);
    filterSection("", "");
  }
  function filterSection(issue: string, query: string) {
    setReason(issue);
    setSearch(query);
    setLimit(25);
    setOpen("");
  }
  const columns = [
    ["subtotal", "Pre-tax"],
    ["igst", "IGST"],
    ["cgst", "CGST"],
    ["sgst", "SGST"],
    ["unallocated", "Unallocated"],
    ["tax", "GST"],
  ] as const;
  const amounts = columns.filter(
    ([key]) => key !== "unallocated" || groups.some((group) => group.unallocated !== 0n),
  );
  return (
    <>
      <header className="ac-row">
        <div>
          <h2>{form} workpaper</h2>
          <small>
            {report.month} · {papers.gstin || "Missing company GSTIN"} ·{" "}
            {salesOnly
              ? "Taxable B2B sales and registered credit notes"
              : "Net B2B sales and book purchases"}
          </small>
        </div>
        <Button
          variant="outline"
          disabled={salesOnly && !report.sale.count}
          onClick={() => download(exportCsv(papers), report.month, form.toLowerCase())}
        >
          <Download /> Export {form} CSV
        </Button>
      </header>
      {!salesOnly && <TaxComparison key={papers.gstin} papers={papers} />}
      {salesOnly && <Preparation papers={papers} report={report} go={go} />}
      {(papers.salesGap || (!salesOnly && papers.purchasesGap)) && (
        <p className="gst-warning">
          <TriangleAlert size={15} aria-hidden />
          The register differs from the ledger. Reconcile the difference above before using these
          figures.
        </p>
      )}
      {!salesOnly && papers.negativeOutward && (
        <p className="gst-warning">
          <TriangleAlert size={15} aria-hidden />
          Credit notes leave a negative outward amount. Raven keeps signed book values. Check the
          portal’s treatment of negative amounts before preparing the return.
        </p>
      )}
      <div className="ac-grid gst-paper" tabIndex={0}>
        <table aria-label={form + " book figures"}>
          <thead>
            <tr>
              <th>Section</th>
              <th className="ac-num">Docs</th>
              {amounts.map(([key, name]) => (
                <th className="ac-num" key={key}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.label} data-selected={section === group || undefined}>
                <td>
                  {group.count ? (
                    <button
                      type="button"
                      className="gst-drill"
                      aria-expanded={section === group}
                      onClick={() => selectSection(group.label)}
                    >
                      <ChevronRight size={14} aria-hidden />
                      {group.label}
                    </button>
                  ) : (
                    <span className="gst-inactive">{group.label}</span>
                  )}
                </td>
                <td className="ac-num">{group.count}</td>
                {amounts.map(([key]) => (
                  <td className="ac-num" key={key}>
                    {amount(group[key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        Held documents are excluded from candidates · No credit eligibility or tax payable
        calculation
      </small>
      {scope.length > 0 && (
        <section className="gst-register">
          <header className="gst-held">
            <div className="ac-row">
              <h2>{section ? section.label : held.length + " held for review"}</h2>
              {section && (
                <InlineButton onClick={() => selectSection("")}>Close section</InlineButton>
              )}
              <small aria-live="polite">
                {matches.length} of {scope.length} match · Filters only affect this list
              </small>
            </div>
            <div className="gst-filters gst-held-filters">
              {reasonCounts.size > 0 && (
                <ControlSelect
                  aria-label="Reason held for review"
                  value={activeReason}
                  onChange={(e) => filterSection(e.target.value, search)}
                >
                  <option value="">All hold reasons</option>
                  {Array.from(reasonCounts, ([issue, count]) => (
                    <option key={issue} value={issue}>
                      ({count}) {issue}
                    </option>
                  ))}
                </ControlSelect>
              )}
              <label className="ac-search">
                <Search size={15} />
                <Input
                  unstyled
                  type="search"
                  aria-label="Search workpaper documents"
                  placeholder="Number, party, GSTIN, HSN"
                  value={search}
                  onChange={(e) => filterSection(activeReason, e.target.value)}
                />
              </label>
              {(activeReason || search) && (
                <Button size="sm" variant="outline" onClick={() => filterSection("", "")}>
                  Clear filters
                </Button>
              )}
            </div>
          </header>
          {!matches.length && <p className="gst-held">No documents match these filters.</p>}
          {matches.length > 0 && <ColumnHead />}
          {matches.slice(0, limit).map(({ row, reasons }) => (
            <DocumentRow
              key={row.doc.id}
              row={row}
              go={go}
              issues={reasons}
              expanded={open === row.doc.id}
              toggle={() => setOpen(open === row.doc.id ? "" : row.doc.id)}
            />
          ))}
          {matches.length > limit && (
            <div className="gst-more">
              <Button variant="outline" onClick={() => setLimit(limit + 25)}>
                Show more documents
              </Button>
            </div>
          )}
        </section>
      )}
      <div className="ac-row">
        <a className="ac-link" href={gstGuides[form]} target="_blank" rel="noreferrer">
          GST Portal guide <ArrowUpRight size={14} />
        </a>
        {salesOnly ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => go({ page: "portal", month: report.month })}
          >
            E-invoice &amp; e-way bills <ArrowUpRight />
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => go({ page: "gstrmatch", month: report.month })}
          >
            Review GSTR-2B <ArrowUpRight />
          </Button>
        )}
      </div>
      {salesOnly && papers.breakdown.length > 0 && <CodeReview papers={papers} go={go} />}
    </>
  );
}

function CategoryReport({ report, gstin, go }: { report: Report; gstin: string; go: Go }) {
  const groups = useMemo(() => categories(gstWorkpapers(report, gstin)), [report, gstin]);
  const [open, setOpen] = useState("");
  return (
    <details className="gst-preflight">
      <summary>GST by category · {report.rows.length} documents</summary>
      <div className="ac-row">
        <p>
          Posting month {report.month} · Candidate amounts include held documents and signed
          returns.
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            download(categoryCsv(groups, report.month), report.month, "gst-categories")
          }
        >
          <Download /> Category CSV
        </Button>
      </div>
      <p>
        Possible B2C includes missing buyer GSTINs, including related credits. Verify domestic
        supply and registration before classification. No B2C large or small split.
      </p>
      <p className="gst-warning">
        Exports and amendments cannot be separated. Books lack export treatment and original filed
        document links. Check source documents and prior returns. Credit notes are shown separately
        from amendments.
      </p>
      {groups.map((group) => (
        <details key={group.label} className="gst-category">
          <summary>
            {group.label} · {group.entries.length} · Pre-tax {amount(group.subtotal)} · GST{" "}
            {amount(group.tax)}
          </summary>
          {group.entries.length ? (
            <PagedRegister rows={group.entries} label={group.label + " pages"}>
              {(visible) => (
                <>
                  <ColumnHead />
                  {visible.map(({ row, reasons }) => (
                    <DocumentRow
                      key={row.doc.id}
                      row={row}
                      issues={reasons}
                      expanded={open === row.doc.id}
                      toggle={() => setOpen(open === row.doc.id ? "" : row.doc.id)}
                      go={go}
                    />
                  ))}
                </>
              )}
            </PagedRegister>
          ) : (
            <small>No documents in this group.</small>
          )}
        </details>
      ))}
    </details>
  );
}
export function GstPage({ books, go, route, member }: ScreenProps) {
  const storage = filingKey(books.company.id, member?.id);
  const current = today().slice(0, 7);
  const [month, setMonth] = useState(route.page === "gst" && route.month ? route.month : current);
  const [view, setView] = useState<"Register" | Form | "Advances">("Register");
  const report = useMemo(() => gstReport(books, month), [books, month]);
  const months = [...new Set([current, ...report.months, ...(month ? [month] : [])])]
    .sort()
    .reverse();
  const [check, setCheck] = useState("");
  const flagged = view === "Register" ? 0 : report.rows.filter((r) => r.flags.length).length;
  const advanceCount = report.advances.reduce((sum, group) => sum + group.rows.length, 0);
  const hasLedgerActivity = [report.sale, report.purchase].some(
    (side) => side.ledgerBase !== 0n || side.ledgerTax !== 0n,
  );
  const balanced = [report.sale, report.purchase].every(
    (side) => side.subtotal === side.ledgerBase && side.tax === side.ledgerTax,
  );
  const overview = (
    <div className="gst-summaries">
      <Summary sales data={report.sale} go={go} />
      <Summary sales={false} data={report.purchase} go={go} />
    </div>
  );
  return (
    <div className="ac gst">
      <header className="ac-row">
        <div>
          <h1>GST review</h1>
          <small>Posting month · Issued documents less active returns · Offline review</small>
        </div>
        <div className="ac-tools">
          <GstGuide view={view} />
          <ControlSelect
            aria-label="Posting month"
            value={month}
            onChange={(e) => {
              setCheck("");
              setMonth(e.target.value);
            }}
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
      {view === "Register" && (
        <>
          <FilingTracker key={storage + month} storage={storage} month={month} />
          {month && report.rows.length > 0 && (
            <CategoryReport key={month} report={report} gstin={books.company.taxId} go={go} />
          )}
        </>
      )}
      {balanced && report.rows.length > 0 && (view === "GSTR-1" || view === "GSTR-3B") ? (
        <details className="gst-ledger-summary" key={month}>
          <summary>
            Ledger totals · Output GST {amount(report.sale.tax)} · Input GST{" "}
            {amount(report.purchase.tax)}{" "}
            <span>
              <Check size={14} aria-hidden /> Register matches ledger
            </span>
          </summary>
          {overview}
        </details>
      ) : (
        overview
      )}
      {report.rows.some((r) => !r.posted) && (
        <p className="gst-warning">
          <TriangleAlert size={15} aria-hidden />* Missing postings use the document date. Check
          these rows against the ledger.
        </p>
      )}
      <div className="ac-row">
        <div className="ac-tabs" role="group" aria-label="GST view">
          {(["Register", "GSTR-1", "GSTR-3B", "Advances"] as const).map((name) => (
            <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>
              {name}
              {name === "Advances" && advanceCount > 0 && " · " + advanceCount}
            </button>
          ))}
        </div>
        {month && flagged > 0 && (
          <InlineButton
            onClick={() => {
              setCheck("any");
              setView("Register");
            }}
          >
            Review all {flagged} flagged in register <ChevronRight size={14} />
          </InlineButton>
        )}
        {view === "Register" && (
          <div className="ac-tools">
            <Button
              size="sm"
              variant="outline"
              onClick={() => go({ page: "portal", ...(month && { month }) })}
            >
              E-invoice &amp; e-way bills <ArrowUpRight />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => go({ page: "gstrmatch", ...(month && { month }) })}
            >
              Review GSTR-2B <ArrowUpRight />
            </Button>
          </div>
        )}
      </div>

      {view !== "Register" && !month ? (
        <section className="ac-empty">
          <h2>Choose a posting month for {view}</h2>
          <small>Monthly workpapers keep different periods separate.</small>
          <Button
            variant="outline"
            onClick={() => {
              setCheck("");
              setMonth(
                view === "Advances"
                  ? (report.months[0] ?? current)
                  : report.rows
                      .reduce((latest, row) => (row.date > latest ? row.date : latest), "")
                      .slice(0, 7) || current,
              );
            }}
          >
            Use latest month
          </Button>
        </section>
      ) : view === "Advances" ? (
        <AdvanceWorkpaper key={month} report={report} gstin={books.company.taxId} go={go} />
      ) : view !== "Register" && (report.rows.length > 0 || hasLedgerActivity) ? (
        <Workpaper
          key={month + view}
          report={report}
          gstin={books.company.taxId}
          form={view}
          go={go}
        />
      ) : report.rows.length ? (
        <Documents
          check={check}
          setCheck={setCheck}
          key={month}
          report={report}
          month={month}
          go={go}
        />
      ) : (
        <section className="ac-empty">
          <h2>No issued documents or active notes</h2>
          {month && report.months.length ? (
            <Button
              variant="outline"
              onClick={() => {
                setCheck("");
                setMonth("");
                setView("Register");
              }}
            >
              View all periods
            </Button>
          ) : (
            <small>Issued sales, purchase bills and their active returns will appear here.</small>
          )}
        </section>
      )}
    </div>
  );
}
