import { parse2BJson } from "./gstr2bJson.ts";
import { DateField } from "./DateField";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Download, Eye, FileSpreadsheet, Info, Search, Upload } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { PortalStep } from "./PortalStep";
import { useConfirmation } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { ReviewFlag } from "./ReviewFlag";
import { createDraftStore } from "./draftStore";
import { displayDate, today, totals, type Invoice, type ScreenProps } from "./books.ts";
import { formatPaise } from "./financialStatements.ts";
import { gstinIssue, gstTaxModes } from "./gst.ts";
import { inspectGstin } from "./gstin.ts";
import {
  imsCsv,
  imsChoice,
  imsOptions,
  imsSnapshot,
  type ImsChoice,
  type ImsPlans,
  buckets2B,
  checks2B,
  columns2B,
  example2B,
  export2B,
  fields2B,
  filter2B,
  match2B,
  maxBytes2B,
  openSuppliers2B,
  supplierCsv2B,
  parse2B,
  reviewOptions2B,
  reviewStates2B,
  reviewStatus2B,
  template2B,
  totals2B,
  type Decisions2B,
  type MatchGroup,
  type ReviewState2B,
  type StatementRow,
} from "./gstrMatch.ts";
import "./accounts.css";
import "./gstrMatch.css";

type Statement = {
  version: number;
  name: string;
  rows: StatementRow[];
  warning?: string;
  month: string;
  recipient: string;
};
type Source = Statement | "demo";
const reviews = createDraftStore<{
  statement: Statement;
  supplier: string;
  filter: string;
  query: string;
  review: string;
  plans: ImsPlans;
  decisions: Decisions2B;
}>();
type ReviewData = { invoices: Invoice[] | undefined; go: ScreenProps["go"] };
type GroupReview = ReviewData & {
  group: MatchGroup;
  status: ReviewState2B | null;
  proposal: ImsChoice | null;
  onPlan: (choice: ImsChoice) => void;
  onReview: (status: ReviewState2B) => void;
};

function download(name: string, content: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  link.download = name + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function Guide() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Info /> More info
      </Button>
      {open && (
        <PortalStep guide title="GSTR-2B matching guide" close={() => setOpen(false)}>
          <div className="gm-guide">
            <h3>Matching rules and tax rounding</h3>
            <p>
              Supplier GSTIN + supplier invoice number in the bill reference + April–March FY. Raven
              compares all file rows with issued purchases across months. Only bills dated this
              month appear as missing from 2B.
            </p>
            <p>
              Raven checks regular GSTIN formats, state codes and checksums offline. Confirm
              registration status separately on the GST Portal.
            </p>
            <p>
              Raven compares the saved bill date, pre-tax subtotal, invoice value and GST split to
              the paise. Local tax assigns any spare paise to SGST. Review timing differences
              separately.
            </p>
            <h3>Review and export</h3>
            <p>
              Expand a discrepancy to update its review status. Duplicate and Check bill groups stay
              open until the source data is corrected. Reviewing a group leaves its match result
              unchanged. Counts cover all groups. Filtered totals and CSV include every source row,
              including duplicates. Tax includes unallocated book tax and any 2B cess. CSV
              differences appear once per group.
            </p>
            <h3>Open portal JSON</h3>
            <p>
              Choose the return month and open one complete, unzipped GSTR-2B JSON file. Regular
              forward-charge B2B invoices must have invoice-level tax amounts and matching supplier
              summaries (cpsumm.b2b). Split files and item-level formats are unsupported.
              Amendments, notes, imports and other sections are excluded. Check ITC availability and
              IMS actions on the portal before claiming credit.
            </p>
            <h3>Prepare a CSV worksheet</h3>
            <WorksheetSteps />
          </div>
        </PortalStep>
      )}
    </>
  );
}

function WorksheetSteps() {
  return (
    <>
      <ol>
        <li>
          Download GSTR-2B details in Excel from the GST Portal. Check the recipient GSTIN and
          select the statement month before choosing a file.
        </li>
        <li>
          Keep regular B2B invoices only, one row per invoice. Remove totals, amendments, notes,
          imports and reverse-charge supplies. Preserve invoice numbers as text.
        </li>
        <li>
          Save that sheet as UTF-8 CSV with comma separators. Use DD-MM-YYYY or YYYY-MM-DD dates and
          rupees with up to two decimals. Enter 0 for nil tax.
        </li>
      </ol>
      <code>{template2B}</code>
      <p>
        Supplier name and cess columns are optional. Raven has no separate cess field. Any non-zero
        cess needs review.
      </p>
    </>
  );
}

function BillPreview({
  bill,
  close,
  go,
}: {
  bill: Invoice;
  close: () => void;
  go: ScreenProps["go"];
}) {
  return (
    <PortalStep
      key={bill.id}
      back="Back to review"
      title={"Purchase bill " + bill.number}
      close={close}
    >
      <div className="gm-preview">
        <div>
          <strong>
            <bdi>{bill.party.name}</bdi>
          </strong>
          <p>
            <bdi>{bill.party.taxId || "Missing GSTIN"}</bdi> · {displayDate(bill.date)}
          </p>
          <p>
            Supplier invoice · <bdi>{bill.reference || "No reference"}</bdi>
          </p>
          <p>
            Saved recipient GSTIN · <bdi>{bill.company?.taxId || "Missing"}</bdi>
          </p>
          <p>
            Place of supply · <bdi>{bill.placeOfSupply || "Missing"}</bdi> · Tax mode ·{" "}
            {bill.taxMode ? gstTaxModes[bill.taxMode] : "Unspecified"}
          </p>
        </div>
        <div className="gm-scroll" role="region" aria-label="Purchase bill items" tabIndex={0}>
          <table aria-label="Line items">
            <thead>
              <tr>
                <th>Item</th>
                <th>Qty</th>
                <th>Rate</th>
                <th>GST</th>
                <th>Line total</th>
              </tr>
            </thead>
            <tbody>
              {bill.items.map((item, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- Issued lines have a fixed order and may repeat.
                <tr key={index}>
                  <td>
                    <bdi>{item.description}</bdi>
                    {item.hsn && <small>HSN / SAC {item.hsn}</small>}
                  </td>
                  <td>
                    {item.quantity} {item.unit}
                  </td>
                  <td>{formatPaise(item.rate)}</td>
                  <td>{item.taxBps / 100}%</td>
                  <td>{formatPaise(totals([item]).total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl>
          <dt>Taxable value</dt>
          <dd>{formatPaise(bill.subtotal)}</dd>
          <dt>GST</dt>
          <dd>{formatPaise(bill.tax)}</dd>
          <dt>Bill total</dt>
          <dd>{formatPaise(bill.total)}</dd>
        </dl>
        <div className="ac-row">
          <small>Read-only preview</small>
          <div className="ac-tools">
            <Button
              onClick={() => {
                close();
                go({ page: "invoice", id: bill.id });
              }}
            >
              Open bill
            </Button>
          </div>
        </div>
      </div>
    </PortalStep>
  );
}

function Comparison({ group, invoices, status, onReview, proposal, onPlan, go }: GroupReview) {
  const [limit, setLimit] = useState(50);
  const [billId, setBillId] = useState<string>();
  const bill = billId && invoices?.find((invoice) => invoice.id === billId);
  const docs = [...group.books, ...group.statement];
  if (group.candidate) docs.push(group.candidate);
  const book = group.books[0];
  const row = group.statement[0];
  return (
    <div className="gm-detail">
      <div className="ac-row">
        <strong>{group.reason}</strong>
        <small>
          {group.candidate ? (
            "Comparison only. Review each exception separately."
          ) : (
            <>
              FY {group.fy} · {group.books.length} in books · {group.statement.length} in 2B
            </>
          )}
        </small>
      </div>
      <div className="gm-scroll" role="region" aria-label="Invoice comparison" tabIndex={0}>
        <table aria-label="Invoice comparison in rupees">
          <thead>
            <tr>
              <th>Source</th>
              <th>Supplier invoice</th>
              {columns2B.map((field) => (
                <th key={field}>{fields2B[field]}</th>
              ))}
              <th>Unallocated</th>
            </tr>
          </thead>
          <tbody>
            {docs.slice(0, limit).map((doc) => (
              <tr key={"bill" in doc ? doc.id : "line-" + doc.line}>
                <td>
                  {doc === group.candidate && <small>Possible link</small>}
                  {"bill" in doc ? (
                    invoices ? (
                      <button
                        className="ac-link"
                        aria-expanded={billId === doc.id}
                        onClick={() => setBillId(billId === doc.id ? undefined : doc.id)}
                      >
                        Open <bdi>{doc.bill}</bdi>
                        <Eye size={14} />
                      </button>
                    ) : (
                      <bdi>{doc.bill}</bdi>
                    )
                  ) : (
                    "2B · Line " + doc.line
                  )}
                </td>
                <td>
                  <bdi>{doc.reference || "No reference"}</bdi>
                  <small>
                    <bdi>{doc.supplier || doc.gstin}</bdi>
                  </small>
                </td>
                {columns2B.map((field) => {
                  const value = doc[field];
                  return (
                    <td
                      key={field}
                      className={group.differences.includes(field) ? "gm-diff" : undefined}
                    >
                      {value === null
                        ? "—"
                        : typeof value === "string"
                          ? displayDate(value)
                          : formatPaise(value)}
                    </td>
                  );
                })}
                <td>{"unallocated" in doc ? formatPaise(doc.unallocated) : "—"}</td>
              </tr>
            ))}
          </tbody>
          {group.status === "Mismatch" && book && row && (
            <tfoot>
              <tr>
                <th colSpan={2}>Books less 2B</th>
                {columns2B.map((field) => {
                  const left = book[field];
                  const right = row[field];
                  return (
                    <td key={field}>
                      {typeof left === "bigint" && typeof right === "bigint"
                        ? formatPaise(left - right)
                        : "—"}
                    </td>
                  );
                })}
                <td>—</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {limit < docs.length && (
        <Button size="sm" variant="outline" onClick={() => setLimit(limit + 50)}>
          Show more documents
        </Button>
      )}
      {group.statement.length > 0 && (
        <div className="ac-row gm-decision">
          {proposal ? (
            <>
              <small>Local IMS proposal only</small>
              <div className="ac-tabs" role="group" aria-label="Local IMS proposal">
                {imsOptions.map((choice) => (
                  <button
                    key={choice}
                    aria-pressed={choice === proposal}
                    onClick={() => onPlan(choice)}
                  >
                    {choice}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <small>Resolve duplicates or bill issues before planning IMS actions.</small>
          )}
        </div>
      )}
      {status && (
        <div className="ac-row gm-decision">
          <small>{checks2B[group.status]}</small>
          <div className="ac-tabs" role="group" aria-label="Discrepancy review status">
            {reviewOptions2B(group).map((state) => (
              <button key={state} aria-pressed={state === status} onClick={() => onReview(state)}>
                {state}
              </button>
            ))}
          </div>
        </div>
      )}
      {bill && <BillPreview bill={bill} go={go} close={() => setBillId(undefined)} />}
    </div>
  );
}

function Result({ month, ...props }: GroupReview & { month: string }) {
  const { group, status } = props;
  const [open, setOpen] = useState(false);
  const doc = group.books[0] ?? group.statement[0]!;
  const outside = !doc.date.startsWith(month);
  const toggle = () => setOpen(!open);
  return (
    <div className="gm-result">
      <div className="gm-summary">
        <button className="gm-row" aria-expanded={open} onClick={toggle}>
          <span>
            <bdi>{doc.reference || "No reference"}</bdi>
            <small>
              {group.status === "Duplicate"
                ? "FY " + group.fy
                : displayDate(doc.date) + (outside ? " · Other month" : "")}
            </small>
          </span>
          <span>
            <bdi>{doc.supplier || group.statement[0]?.supplier || "Supplier"}</bdi>
            <small>
              <bdi>{doc.gstin || "Missing GSTIN"}</bdi>
            </small>
          </span>
          {[
            { label: "Books", side: group.books },
            { label: "2B", side: group.statement },
          ].map(({ label, side }) => (
            <span className="gm-value" key={label}>
              <small>{label}</small>
              {side.length > 1
                ? side.length + " records"
                : side[0]
                  ? formatPaise(side[0].total)
                  : "—"}
            </span>
          ))}
          <span className="gm-status" data-status={group.status}>
            {group.status}
            {props.proposal && props.proposal !== "Unreviewed" && (
              <small>IMS draft · {props.proposal}</small>
            )}
            {status && <small data-review={status}>{status}</small>}
          </span>
          {group.status === "Matched" && <ChevronRight size={15} aria-hidden />}
        </button>
        {group.status !== "Matched" && (
          <ReviewFlag
            label={doc.reference || "No reference"}
            reasons={[group.reason]}
            expanded={open}
            toggle={toggle}
          />
        )}
      </div>
      {open && <Comparison {...props} />}
    </div>
  );
}

function Review({
  go,
  groups,
  month,
  company,
  invoices,
  companyId,
  source,
}: ReviewData & {
  groups: MatchGroup[];
  month: string;
  company: string;
  companyId: string;
  source: Source;
}) {
  const saved = reviews.get(companyId);
  const previous = saved?.statement === source ? saved : undefined;
  const [filter, setFilter] = useState(previous?.filter ?? "All");
  const [query, setQuery] = useState(previous?.query ?? "");
  const [review, setReview] = useState(previous?.review ?? "All");
  const [supplier, setSupplier] = useState(previous?.supplier ?? "");
  const [plans, setPlans] = useState<ImsPlans>(() => previous?.plans ?? new Map());
  const [decisions, setDecisions] = useState<Decisions2B>(() => previous?.decisions ?? new Map());
  useEffect(() => {
    if (source !== "demo")
      reviews.set(companyId, {
        statement: source,
        supplier,
        filter,
        query,
        review,
        decisions,
        plans,
      });
  }, [companyId, source, supplier, filter, query, review, decisions, plans]);
  const [limit, setLimit] = useState(50);
  const suppliers = useMemo(() => openSuppliers2B(groups, decisions), [groups, decisions]);
  const { counts, visible, totals } = useMemo(() => {
    if (supplier) {
      const visible = suppliers.get(supplier)?.issues ?? [];
      return { visible, totals: totals2B(visible), counts: new Map<string, number>() };
    }
    const exceptions = filter === "Exceptions";
    const result = filter2B(groups, decisions, exceptions ? "All" : filter, review, query);
    if (!exceptions) return result;
    const visible = result.visible.filter((group) => group.status !== "Matched");
    return { counts: result.counts, visible, totals: totals2B(visible) };
  }, [groups, decisions, filter, review, query, supplier, suppliers]);
  const proposed = groups.filter((group) => {
    const choice = imsChoice(group, plans);
    return choice && choice !== "Unreviewed";
  }).length;
  const discrepancies = groups.length - (counts.get("Matched") ?? 0);
  function mark(group: MatchGroup, status: ReviewState2B) {
    setDecisions((current) => {
      const next = new Map(current);
      if (status === "To review") next.delete(group.key);
      else next.set(group.key, { status, books: group.books });
      return next;
    });
  }
  return (
    <>
      <section className="gm-ims">
        <div className="ac-row">
          <strong>IMS worksheet · {proposed} proposed actions</strong>
          <Button
            variant="outline"
            disabled={!groups.some((group) => group.statement.length)}
            onClick={() =>
              download(
                (invoices ? "" : "demo-") + "ims-local-" + month,
                imsCsv(
                  groups,
                  plans,
                  month,
                  company,
                  source === "demo" ? "Demo" : source.recipient,
                ),
              )
            }
          >
            <Download /> All 2B rows · IMS CSV
          </Button>
        </div>
        <small>
          Expand an invoice to plan an action. This statement does not show live IMS availability.
          Verify pending restrictions and deadlines on the portal. Inaction there may mean deemed
          acceptance. Local choices never update IMS or establish ITC eligibility.{" "}
          <a
            href="https://tutorial.gst.gov.in/downloads/news/final_faqs_on_ims_22_09_2024.pdf"
            target="_blank"
            rel="noreferrer"
          >
            IMS guide
          </a>
        </small>
      </section>
      {visible.length > 0 && (
        <div className="gm-totals">
          <div>
            <strong aria-live="polite">
              {visible.length} of {groups.length} invoice groups
            </strong>
            <small>Filtered totals · Includes duplicates</small>
          </div>
          {[
            { label: "Books", value: totals.books, tax: totals.booksTax },
            { label: "2B", value: totals.statement, tax: totals.statementTax },
            { label: "Books less 2B", value: totals.difference, tax: totals.taxDifference },
          ].map(({ label, value, tax }) => (
            <div
              key={label}
              className={label === "Books less 2B" && (value || tax) ? "gm-gap" : undefined}
            >
              <small>{label}</small>
              <strong>{formatPaise(value)}</strong>
              <small>Tax {formatPaise(tax)}</small>
            </div>
          ))}
        </div>
      )}
      {(supplier || suppliers.size > 0) && (
        <div className="gm-supplier">
          <ControlSelect
            aria-label="Supplier with open issues"
            value={supplier}
            onChange={(event) => {
              setSupplier(event.target.value);
              setLimit(50);
            }}
          >
            <option value="">All suppliers</option>
            {supplier && !suppliers.has(supplier) && (
              <option value={supplier}>{supplier} · 0 open</option>
            )}
            {[...suppliers].map(([id, entry]) => (
              <option key={id} value={id}>
                {entry.name.slice(0, 36)} · {entry.issues.length} open · {id}
              </option>
            ))}
          </ControlSelect>
          {supplier ? (
            <>
              <small>{supplier} · Open issues only · Review notes excluded</small>
              <Button
                variant="outline"
                disabled={!visible.length}
                onClick={() => {
                  const csv = supplierCsv2B(visible, decisions, supplier, month, company);
                  if (csv)
                    download(
                      (invoices ? "" : "demo-") + "gstr-2b-follow-up-" + month + "-" + supplier,
                      csv,
                    );
                }}
              >
                <Download /> Follow-up CSV
              </Button>
            </>
          ) : (
            <small>Choose a supplier to review open issues and download a follow-up CSV.</small>
          )}
        </div>
      )}
      {!supplier && (
        <div className="ac-row gm-controls">
          <label className="ac-search">
            <Search size={15} />
            <Input
              unstyled
              type="search"
              aria-label="Search invoices"
              placeholder="Supplier, GSTIN or number"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(50);
              }}
            />
          </label>
          <div className="ac-tools">
            <ControlSelect
              aria-label="Filter by match result"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setLimit(50);
              }}
            >
              {["All", "Exceptions", ...buckets2B].map((label) => (
                <option key={label} value={label}>
                  {label === "All" ? "All results" : label} (
                  {label === "Exceptions" ? discrepancies : (counts.get(label) ?? 0)})
                </option>
              ))}
            </ControlSelect>
            <ControlSelect
              aria-label="Filter by review status"
              value={review}
              onChange={(event) => {
                setReview(event.target.value);
                setLimit(50);
              }}
            >
              <option value="All">All review states</option>
              {reviewStates2B.map((state) => (
                <option key={state} value={state}>
                  {state} ({counts.get(state) ?? 0})
                </option>
              ))}
            </ControlSelect>
            {(query || review !== "All" || filter !== "All") && (
              <Button
                variant="ghost-muted"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setReview("All");
                  setFilter("All");
                  setLimit(50);
                }}
              >
                Clear filters
              </Button>
            )}
            <Button
              variant="outline"
              disabled={!visible.length}
              onClick={() =>
                download(
                  (invoices ? "" : "demo-") + "gstr-2b-review-" + month,
                  export2B(visible, month, company, decisions),
                )
              }
            >
              <Download /> Export CSV
            </Button>
          </div>
        </div>
      )}
      {visible.length ? (
        <div className="gm-register">
          <div className="gm-row gm-head" aria-hidden="true">
            <span>Invoice / Date</span>
            <span>Supplier / GSTIN</span>
            <span>Books total</span>
            <span>2B total</span>
            <span>Result</span>
          </div>
          {visible.slice(0, limit).map((group) => (
            <Result
              key={group.key}
              go={go}
              group={group}
              invoices={invoices}
              month={month}
              status={reviewStatus2B(group, decisions)}
              proposal={imsChoice(group, plans)}
              onPlan={(choice) =>
                setPlans((current) => {
                  const next = new Map(current);
                  if (choice === "Unreviewed") next.delete(group.key);
                  else next.set(group.key, { choice, snapshot: imsSnapshot(group) });
                  return next;
                })
              }
              onReview={(status) => mark(group, status)}
            />
          ))}
          {visible.length > limit && (
            <div className="gm-more">
              <Button variant="outline" size="sm" onClick={() => setLimit(limit + 50)}>
                Show more · {visible.length - limit} remaining
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="ac-empty">
          <h2>{supplier ? "No open issues for this GSTIN" : "No groups match these filters"}</h2>
          <Button
            variant="outline"
            onClick={() => {
              setSupplier("");
              setQuery("");
              setFilter("All");
              setReview("All");
              setLimit(50);
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
    </>
  );
}

function Workspace({ books, route, go, member }: ScreenProps) {
  const { id, taxId } = books.company;
  const { request, dialog } = useConfirmation();
  const [source, setSource] = useState<Source | undefined>(() => reviews.get(id)?.statement);
  const [month, setMonth] = useState(() =>
    source && source !== "demo"
      ? source.month
      : route.page === "gstrmatch" && route.month
        ? route.month
        : today().slice(0, 7),
  );
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const demo = source === "demo";
  const companyIssue = gstinIssue(inspectGstin(taxId), "Company");
  const changedRecipient = source && !demo && source.recipient !== taxId;
  const company = demo ? "Demo Trading Co · Synthetic" : books.company.name;
  const validMonth = /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month);
  const groups = useMemo(
    () =>
      source === "demo"
        ? example2B(month)
        : source && !changedRecipient
          ? match2B(books.invoices, source.rows, month, taxId)
          : [],
    [source, books.invoices, month, changedRecipient, taxId],
  );
  const billCount = useMemo(
    () =>
      demo
        ? 0
        : books.invoices.filter(
            (i) => i.kind === "purchase" && i.status === "issued" && i.date.slice(0, 7) === month,
          ).length,
    [books.invoices, month, demo],
  );

  function changeStatement(next?: Statement) {
    function apply() {
      reviews.delete(id);
      setSource(next);
      setError("");
      if (!next && route.page === "gstrmatch" && route.month) setMonth(route.month);
    }
    const decisions = (reviews.get(id)?.decisions.size ?? 0) + (reviews.get(id)?.plans.size ?? 0);
    if (!decisions || demo) return apply();
    request({
      title: next ? "Replace statement?" : "Clear statement?",
      description: `This will discard ${decisions} review or IMS ${decisions === 1 ? "decision" : "decisions"} for ${month}. Cancel and export the review first if you need a copy. Your books stay unchanged.`,
      action: next ? "Replace statement" : "Clear statement",
      destructive: true,
      onConfirm: apply,
    });
  }
  function importFiles(files: FileList | null) {
    if (reading || !validMonth) return;
    if (!files?.length) return;
    const file = files[0]!;
    if (files.length !== 1 || !/\.(csv|json)$/i.test(file.name)) {
      setError("Choose one CSV or JSON statement.");
      return;
    }
    void read(file);
  }

  async function read(file: File) {
    setReading(true);
    setError("");
    try {
      if (file.size > maxBytes2B) throw new Error("Use a file up to 8 MB.");
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const statement =
        /\.json$/i.test(file.name) || /^\s*[[{]/.test(content)
          ? parse2BJson(content, taxId, month)
          : { rows: parse2B(content, taxId) };
      changeStatement({
        version: source && source !== "demo" ? source.version + 1 : 1,
        name: file.name,
        ...statement,
        month,
        recipient: taxId,
      });
    } catch (err) {
      setError(
        err instanceof TypeError
          ? "Use UTF-8 CSV or JSON."
          : err instanceof Error
            ? err.message
            : "Unable to read this file.",
      );
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="ac gm" data-example={demo || undefined}>
      {dialog}
      <header className="ac-row">
        <div>
          <h1>GSTR-2B matching</h1>
          <small>
            <bdi>{company}</bdi> ·{" "}
            {demo ? "Example company" : books.company.taxId || "Company GSTIN missing"} · Regular
            B2B purchases
          </small>
        </div>
        <Guide />
      </header>
      <input
        ref={input}
        hidden
        type="file"
        accept=".csv,.json"
        aria-label="GSTR-2B B2B CSV or JSON"
        onChange={(event) => {
          importFiles(event.target.files);
          event.target.value = "";
        }}
      />
      {source ? (
        <section className="ac-row gm-source">
          <div className="ac-tools">
            <FileSpreadsheet size={21} />
            <div>
              <h2>{demo ? "Synthetic example" : <bdi dir="ltr">{source.name}</bdi>}</h2>
              <small>
                {month} ·{" "}
                {demo
                  ? "5 example bills · 5 statement rows · Your books are excluded"
                  : source.rows.length +
                    (source.rows.length === 1 ? " statement row" : " statement rows") +
                    " · " +
                    billCount +
                    (billCount === 1 ? " issued purchase" : " issued purchases")}
              </small>
            </div>
          </div>
          <div className="ac-tools">
            <Button disabled={reading} variant="outline" onClick={() => changeStatement()}>
              {demo ? "Exit example" : "Clear statement"}
            </Button>
            {!demo && (
              <Button disabled={reading} variant="outline" onClick={() => input.current?.click()}>
                <Upload /> {reading ? "Reading…" : "Replace for " + month}
              </Button>
            )}
          </div>
        </section>
      ) : (
        <section className="gm-source gm-import" aria-label="Import GSTR-2B">
          <div className="ac-row">
            <label className="gm-month">
              Statement month
              <DateField
                nativeInput
                type="month"
                required
                disabled={reading || !!source}
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setError("");
                }}
              />
            </label>
            <small aria-live="polite">
              {billCount} issued {billCount === 1 ? "purchase" : "purchases"} this month
            </small>
          </div>
          <div
            className="gm-drop"
            data-dragging={dragging || undefined}
            aria-busy={reading}
            onDragOver={(event) => {
              event.preventDefault();
              const allowed = validMonth && !reading && event.dataTransfer.types.includes("Files");
              event.dataTransfer.dropEffect = allowed ? "copy" : "none";
              setDragging(allowed);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              importFiles(event.dataTransfer.files);
            }}
          >
            <FileSpreadsheet size={32} strokeWidth={1.5} />
            <div>
              <h2>Drop your GSTR-2B statement here</h2>
              <small>One portal JSON or prepared CSV · Up to 20,000 rows and 8 MB</small>
            </div>
            <Button disabled={!validMonth || reading} onClick={() => input.current?.click()}>
              <Upload /> {reading ? "Reading…" : "Choose statement"}
            </Button>
          </div>
          <div className="ac-row">
            <Button
              size="sm"
              variant="ghost-muted"
              onClick={() => download("gstr-2b-template", "\uFEFF" + template2B + "\r\n")}
            >
              <Download /> CSV template
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!validMonth || reading}
              onClick={() => {
                setSource("demo");
                setError("");
              }}
            >
              Try example
            </Button>
          </div>
        </section>
      )}
      {!validMonth && <div role="alert">Choose a valid statement month.</div>}
      {!demo && companyIssue && (
        <div className="gm-alert" role="alert">
          {companyIssue} Bills will stay open for review and files naming a recipient cannot be
          loaded.{" "}
          {member ? (
            "Ask the owner to check the company GSTIN."
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => go({ page: "settings", section: "company" })}
            >
              Check company GSTIN
            </Button>
          )}
        </div>
      )}
      {source && !demo && source.warning && (
        <div className="gm-alert" role="alert">
          {source.warning}
        </div>
      )}
      {source && route.page === "gstrmatch" && route.month && route.month !== month && (
        <div className="gm-alert" role="status">
          Your open statement is for {month}. Export your review before clearing it to check{" "}
          {route.month}.
        </div>
      )}
      {changedRecipient && (
        <div className="gm-alert" role="alert">
          The company GSTIN changed. Check the recipient and reload the file to resume matching.
        </div>
      )}
      {error && (
        <div className="gm-alert" role="alert">
          {error} {source ? "The previous statement is still loaded." : "No statement loaded."}
        </div>
      )}
      <small>
        Offline only · No filing, ITC decision or changes to books.{" "}
        {source &&
          !demo &&
          "Export before replacing or clearing the file, locking Raven or reloading. Reviews stay in this tab."}
      </small>

      {source && !changedRecipient && (
        <Review
          key={source === "demo" ? "demo" : source.version}
          go={go}
          companyId={id}
          source={source}
          groups={groups}
          month={month}
          company={company}
          invoices={demo ? undefined : books.invoices}
        />
      )}
    </div>
  );
}

export function GstrMatch(p: ScreenProps) {
  return <Workspace key={p.books.company.id} {...p} />;
}
