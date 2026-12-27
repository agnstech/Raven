import { LiveRequest, BillChanges } from "./LiveRequest";
import { IrnExport } from "./IrnExport";
import { CancelEway } from "./CancelEway";
import { EwayBill } from "./EwayBill";
import { MovementSummary, fullAddress } from "./EwayMovement";
import { canPost } from "./members";
import { Fragment, useEffect, useMemo, useState, type FormEvent } from "react";
import { PortalStep } from "./PortalStep";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Info,
  FileText,
  History,
  TriangleAlert,
  Plus,
  Search,
  Truck,
} from "lucide-react";
import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Copy, labelClass } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { DateField } from "./DateField";
import { formatPaise } from "./financialStatements";
import { LedgerExport } from "./LedgerExport";
import { PagedRegister } from "./PagedRegister";
import { displayDate, money, type Invoice, type ScreenProps } from "./books";
import { indiaDate, type PortalCommand, type PortalRecord } from "./portal";
import { modes } from "./ewayTransport";
import {
  dispatchFields,
  matchesDispatch,
  routes,
  unknownDispatch,
  dispatchReview,
  portalChecks,
} from "./portalReview";
import { manualGstPortals } from "./gstProvider";
import "./accounts.css";
import "./portalRegister.css";

const title = "E-invoice & e-way bills";
const kinds = { irn: "IRN", eway: "E-way bill" };
const inactiveLabels = { cancelled: "Marked cancelled", mistake: "Entered by mistake" };
type Kind = PortalRecord["kind"];
type Details = { p: ScreenProps; invoice: Invoice };

function visibleSale(invoice: Invoice, hasHistory: boolean) {
  return (
    invoice.kind === "sale" &&
    (invoice.status === "issued" || (invoice.status === "void" && hasHistory))
  );
}

function registerRows(
  { company, invoices, portalRecords }: ScreenProps["books"],
  currentDate: string,
) {
  const byInvoice = new Map<string, PortalRecord[]>();
  for (const record of portalRecords ?? []) {
    const records = byInvoice.get(record.invoiceId);
    if (records) records.push(record);
    else byInvoice.set(record.invoiceId, [record]);
  }
  return invoices
    .filter((invoice) => visibleSale(invoice, byInvoice.has(invoice.id)))
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((invoice) => {
      const records = byInvoice.get(invoice.id) ?? [];
      const search = [
        invoice.number,
        invoice.date,
        invoice.party.name,
        invoice.party.taxId,
        invoice.shipTo,
      ]
        .join(" ")
        .toLowerCase();
      return { invoice, search, ...dispatchReview(invoice, records, company.taxId, currentDate) };
    });
}

type Row = ReturnType<typeof registerRows>[number];
const allInvoices = { label: "All invoices", matches: () => true };
const activeBills = { label: "Active bills", matches: (row: Row) => !!row.active };
const expiringToday = { label: "Expiring today", matches: (row: Row) => !!row.expiring };
const expiredBills = { label: "Expired", matches: (row: Row) => !!row.expired };
const checkDetails = {
  label: "Check details",
  matches: (row: Row) =>
    row.stage === "Check invoice date" ||
    row.stage === "Check seller GSTIN" ||
    row.bills.some((bill) => !bill.validThrough),
};
const filters = [
  allInvoices,
  { label: "Awaiting IRN", matches: (row: Row) => row.stage === "No IRN" },
  { label: "Ready for transport", matches: (row: Row) => row.stage === "Ready for transport" },
  { label: "Review delivery", matches: (row: Row) => row.stage === "Review delivery" },
  activeBills,
  expiringToday,
  expiredBills,
  checkDetails,
];
const allReferences = { label: "All references", matches: () => true };
const references = [
  allReferences,
  { label: "With IRN", matches: (row: Row) => !!row.irn },
  { label: "With e-way bill", matches: (row: Row) => row.bills.length > 0 },
  {
    label: "No active reference",
    matches: (row: Row) => row.invoice.status === "issued" && !row.irn && !row.bills.length,
  },
  {
    label: "IRN without e-way bill",
    matches: (row: Row) => row.invoice.status === "issued" && !!row.irn && !row.bills.length,
  },
  { label: "With history", matches: (row: Row) => row.history.length > 0 },
];

function referenceMatches(r: PortalRecord, term: string) {
  return (
    [
      r.number,
      r.ack,
      r.reason,
      r.movement?.dispatchFrom && fullAddress(r.movement.dispatchFrom),
      r.movement?.shipTo && fullAddress(r.movement.shipTo),
    ].some((value) => value?.toLowerCase().includes(term)) || matchesDispatch(r, "", "", term)
  );
}

function exportRows(rows: Row[]) {
  return [
    [
      "Invoice",
      "Invoice date",
      "Invoice status",
      "Customer",
      "Customer tax ID",
      "Amount (INR)",
      "IRN",
      "IRN date",
      "Acknowledgement",
      "E-way bill numbers",
      "Issue dates",
      "Valid through",
      ...Object.keys(dispatchFields({})),
      "Invoice ship to",
      "Dispatch from (submitted)",
      "Ship to (submitted)",
      "Inactive references and reasons",
    ],
    ...rows.map(({ invoice, irn, bills, history }) => [
      invoice.number,
      invoice.date,
      invoice.status,
      invoice.party.name,
      invoice.party.taxId,
      invoice.total,
      irn?.number ?? "",
      irn?.date ?? "",
      irn?.ack ?? "",
      ...(["number", "date", "validThrough"] as const).map((key) =>
        bills.map((bill) => bill[key] ?? "—").join(" | "),
      ),
      ...Object.keys(dispatchFields({})).map((key) =>
        bills
          .map((bill) => {
            const fields = dispatchFields(bill);
            return fields[key as keyof typeof fields] || "—";
          })
          .join(" | "),
      ),
      invoice.shipTo ?? "",
      bills
        .map(({ movement }) => (movement?.dispatchFrom ? fullAddress(movement.dispatchFrom) : "—"))
        .join(" | "),
      bills
        .map(({ movement }) =>
          movement?.shipTo ? fullAddress(movement.shipTo) : movement?.shipToOnIrn ? "On IRN" : "—",
        )
        .join(" | "),
      history
        .map((r) =>
          [
            kinds[r.kind],
            r.number,
            r.date,
            r.inactive && inactiveLabels[r.inactive],
            r.reason,
          ].join(" · "),
        )
        .join("\n"),
    ]),
  ];
}

function Register({ books, go, member, busy, route }: ScreenProps) {
  const [info, setInfo] = useState(false);
  const [movement, setMovement] = useState("");
  const [mode, setMode] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<(typeof filters)[number]>(allInvoices);
  const [reference, setReference] = useState<(typeof references)[number]>(allReferences);
  const [month, setMonth] = useState(route.page === "portal" ? (route.month ?? "") : "");
  const [currentDate, setCurrentDate] = useState(indiaDate);
  useEffect(() => {
    const refresh = () => setCurrentDate(indiaDate());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const all = useMemo(() => registerRows(books, currentDate), [books, currentDate]);
  const months = useMemo(
    () =>
      [
        ...new Set([
          ...all.map(({ invoice }) => invoice.date.slice(0, 7)),
          ...(month ? [month] : []),
        ]),
      ]
        .sort()
        .reverse(),
    [all, month],
  );
  const term = query.trim().toLowerCase();
  const matches = all.flatMap((row) => {
    if (!row.invoice.date.startsWith(month) || !reference.matches(row)) return [];
    const general = row.search.includes(term) || (row.irn && referenceMatches(row.irn, term));
    if (!movement && !mode && general) return [row];
    const bills = row.bills.filter(
      (bill) =>
        matchesDispatch(bill, movement, mode, "") && (general || referenceMatches(bill, term)),
    );
    if (!movement && !mode && (general || row.history.some((r) => referenceMatches(r, term))))
      return [row];
    if (!bills.length) return [];
    return [
      {
        ...row,
        ...dispatchReview(
          row.invoice,
          [...bills, ...row.history, ...(row.irn ? [row.irn] : [])],
          books.company.taxId,
          currentDate,
        ),
      },
    ];
  });
  const rows = matches.filter(status.matches);
  const [preview, setPreview] = useState("");
  const filtered =
    movement || mode || query || status !== allInvoices || month || reference !== allReferences;
  function clearFilters() {
    setMovement("");
    setMode("");
    setQuery("");
    setStatus(allInvoices);
    setReference(allReferences);
    setMonth("");
    setPreview("");
  }

  const issued = rows.filter((row) => row.invoice.status === "issued");
  const value = issued.reduce((sum, row) => sum + BigInt(row.invoice.total), 0n);
  return (
    <div className="ac portal-register">
      <header className="ac-row">
        <div>
          <h1>{title}</h1>
          <small>
            Based on saved references and dates in India. Verify applicability and status on the
            portal.
          </small>
        </div>
        <div className="ac-tools">
          <Button size="sm" variant="outline" aria-expanded={info} onClick={() => setInfo(!info)}>
            <Info /> More info
          </Button>
          <LedgerExport name="portal-register" rows={rows.length ? () => exportRows(rows) : []} />
        </div>
        {info && <PortalGuide close={() => setInfo(false)} />}
      </header>
      <div className="portal-toolbar" role="group" aria-label="Invoice filters">
        <label className="ac-search">
          <Search size={15} />
          <Input
            unstyled
            type="search"
            aria-label="Search invoices, references, vehicles and transporters"
            placeholder="Invoice, reference, vehicle or transporter"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <ControlSelect
          aria-label="Invoice status"
          value={status.label}
          onChange={(e) =>
            setStatus(filters.find((filter) => filter.label === e.target.value) ?? allInvoices)
          }
        >
          {filters.map((filter) => (
            <option key={filter.label} value={filter.label}>
              {filter.label} ({matches.filter(filter.matches).length})
            </option>
          ))}
        </ControlSelect>
        <ControlSelect
          aria-label="Invoice month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        >
          <option value="">All months</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", {
                month: "short",
                year: "numeric",
              })}
            </option>
          ))}
        </ControlSelect>
        <ControlSelect
          aria-label="Saved references"
          value={reference.label}
          onChange={(e) =>
            setReference(references.find((item) => item.label === e.target.value) ?? allReferences)
          }
        >
          {references.map(({ label }) => (
            <option key={label} value={label}>
              {label}
            </option>
          ))}
        </ControlSelect>
      </div>
      <details className="portal-transport">
        <summary>{["Transport filters", movement, mode].filter(Boolean).join(" · ")}</summary>
        <div>
          <ControlSelect
            aria-label="Movement type"
            value={movement}
            onChange={(e) => setMovement(e.target.value)}
          >
            <option value="">All movements</option>
            {[...routes, unknownDispatch].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </ControlSelect>
          <ControlSelect
            aria-label="Transport mode"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="">All modes</option>
            {[...Object.values(modes), unknownDispatch].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </ControlSelect>
          <small>
            Matches saved e-way bills only. Missing details are not inferred from the vehicle.
          </small>
        </div>
      </details>
      <div className="ac-row">
        <small role="status">
          {rows.length === all.length ? rows.length : rows.length + " of " + all.length}{" "}
          {all.length === 1 ? "invoice" : "invoices"} ·{" "}
          {issued.length !== rows.length && issued.length + " issued · "}
          <b>{formatPaise(value)}</b> issued value
        </small>
        {filtered && rows.length > 0 && (
          <InlineButton onClick={clearFilters}>Clear filters</InlineButton>
        )}
      </div>
      {rows.length === 0 && (
        <div className="ac-empty">
          <FileText />
          <h2>{all.length ? "No matching invoices" : "No issued sales invoices"}</h2>
          <p>
            {all.length
              ? "Try another search or clear the filters."
              : "Issue a sales invoice to record its portal references here."}
          </p>
          {filtered && <InlineButton onClick={clearFilters}>Clear filters</InlineButton>}
        </div>
      )}
      <PagedRegister
        key={status.label + reference.label + month + term + movement + mode}
        rows={rows}
        label="Portal register pages"
      >
        {(visible) => (
          <div className="ac-grid" tabIndex={0} role="region" aria-label="Sales invoices">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th className="ac-num">Amount</th>
                  <th>IRN</th>
                  <th>E-way bills</th>
                  <th aria-label="References" />
                </tr>
              </thead>
              <tbody>
                {visible.map(
                  ({
                    invoice,
                    irn,
                    bills,
                    latestBill,
                    active,
                    expiring,
                    expired,
                    history,
                    stage,
                  }) => {
                    const bill =
                      status === expiredBills
                        ? expired
                        : status === expiringToday
                          ? expiring
                          : status === activeBills
                            ? active
                            : status === checkDetails
                              ? bills.find((record) => !record.validThrough)
                              : (expiring ?? latestBill);
                    const end = bill?.validThrough;
                    return (
                      <Fragment key={invoice.id}>
                        <tr>
                          <td>
                            <InlineButton onClick={() => go({ page: "invoice", id: invoice.id })}>
                              {invoice.number} <ArrowUpRight size={13} />
                            </InlineButton>
                            <small className="block">{displayDate(invoice.date)}</small>
                            {invoice.status === "void" && (
                              <span className="portal-inactive">Void</span>
                            )}
                            {!!history.length && (
                              <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                                <History size={12} /> {history.length} inactive
                              </span>
                            )}
                          </td>
                          <td>
                            <bdi>{invoice.party.name}</bdi>
                            <span className="block text-xs text-muted-foreground">
                              {invoice.party.taxId}
                            </span>
                          </td>
                          <td className="ac-num">{money(invoice.total)}</td>
                          <td data-label="IRN">
                            {irn ? (
                              <>
                                <span className="portal-saved">
                                  {irn.number.slice(0, 4)}…{irn.number.slice(-6)}
                                </span>
                                <small className="block">{displayDate(irn.date)}</small>
                              </>
                            ) : (
                              <span className="text-muted-foreground">None saved</span>
                            )}
                          </td>
                          <td data-label="E-way bills">
                            {bill ? (
                              <>
                                <span className="portal-saved">
                                  {bill.number}
                                  {bills.length > 1 && " + " + (bills.length - 1)}
                                </span>
                                <small
                                  className="block"
                                  data-expiry={
                                    end && end <= currentDate
                                      ? end === currentDate
                                        ? "today"
                                        : "expired"
                                      : undefined
                                  }
                                >
                                  {!end
                                    ? "Expiry unknown"
                                    : end === currentDate
                                      ? "Expires today"
                                      : (end < currentDate ? "Expired " : "Through ") +
                                        displayDate(end)}
                                </small>
                              </>
                            ) : !member &&
                              (stage === "Ready for transport" || stage === "Review delivery") ? (
                              <Button
                                variant="outline"
                                size="compact"
                                disabled={busy}
                                aria-label={
                                  (stage === "Review delivery"
                                    ? "Review delivery for "
                                    : "Generate e-way bill for ") + invoice.number
                                }
                                onClick={() =>
                                  go({
                                    page: "portal",
                                    invoiceId: invoice.id,
                                    generateFrom: "list",
                                    ...(month && { month }),
                                  })
                                }
                              >
                                <Truck />{" "}
                                {stage === "Review delivery"
                                  ? "Review delivery"
                                  : "Generate e-way bill"}
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">
                                {stage === "No IRN" || !stage ? "—" : stage}
                              </span>
                            )}
                          </td>
                          <td>
                            {(irn || bills.length > 0 || history.length > 0) && (
                              <Button
                                size="compact"
                                variant="outline"
                                aria-expanded={preview === invoice.id}
                                aria-label={"Details for " + invoice.number}
                                onClick={() => setPreview(preview === invoice.id ? "" : invoice.id)}
                              >
                                Details
                              </Button>
                            )}
                            <Button
                              variant="ghost-muted"
                              size="compact"
                              aria-label={"Open register for " + invoice.number}
                              onClick={() =>
                                go({
                                  page: "portal",
                                  invoiceId: invoice.id,
                                  ...(month && { month }),
                                })
                              }
                            >
                              Open <ArrowRight />
                            </Button>
                          </td>
                        </tr>
                        {preview === invoice.id && (
                          <tr className="portal-expanded">
                            <td colSpan={6}>
                              <div className="grid gap-4">
                                <div>
                                  <bdi>{invoice.party.name}</bdi> · {displayDate(invoice.date)} ·{" "}
                                  {money(invoice.total)}
                                  {invoice.status === "void" && (
                                    <span className="portal-inactive">Void</span>
                                  )}
                                </div>
                                {!irn && !bills.length && (
                                  <small>No active references saved.</small>
                                )}
                                {[...(irn ? [irn] : []), ...bills, ...history].map((record) => (
                                  <section key={record.id} className="grid min-w-0 gap-1">
                                    <h2>
                                      {kinds[record.kind]}{" "}
                                      {record.inactive && (
                                        <span className="portal-inactive">
                                          {inactiveLabels[record.inactive]}
                                        </span>
                                      )}
                                    </h2>
                                    <ReferenceData record={record} invoice={invoice} />
                                    {record.inactive && (
                                      <small className="wrap-anywhere">{record.reason}</small>
                                    )}
                                  </section>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>
        )}
      </PagedRegister>
    </div>
  );
}

function PortalGuide({ close }: { close: () => void }) {
  const portals = manualGstPortals();
  return (
    <PortalStep guide title="Recording portal references" close={close}>
      <div className="text-[13px] leading-5">
        <p>
          Use Open to record an externally issued IRN or e-way bill. Expand Details to see all saved
          references, including inactive entries. Marking a reference inactive keeps it in history
          and changes nothing on the portal.
        </p>
        <ul className="portal-checks">
          <li>
            Awaiting IRN shows issued sales without a saved IRN or e-way bill. Check whether these
            documents apply before proceeding.
          </li>
          <li>
            Ready for transport opens the shipment form. Review delivery flags a separate ship-to
            address. Check details flags a date or seller GSTIN issue, or missing bill validity.
          </li>
          <li>
            Active bills include those expiring today. An invoice with several consignments can
            appear under multiple filters.
          </li>
          <li>
            Compare both parties’ tax IDs, invoice number, date and total with the portal record.
          </li>
          <li>Match the IRN and acknowledgement or the bill number, vehicle and validity dates.</li>
        </ul>
        {portals.length > 0 && (
          <>
            <h2>Official portals</h2>
            <p className="mt-1 mb-3 text-muted-foreground">
              Offline checks cannot confirm GST registration. Use the portals below for manual
              checks. Owners can generate e-way bills from an IRN for road, rail, air or ship
              through GSTINAPI.in, and cancel eligible bills. Manual entries stay in the register.
            </p>
            <div className="flex flex-wrap gap-4">
              {portals.map(({ capability, label, href }) => (
                <a
                  key={capability}
                  className="ac-link"
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {label} <ArrowUpRight size={14} />
                </a>
              ))}
            </div>
            <p className="mt-3 text-muted-foreground">
              If a request times out, check the portal for an existing IRN or e-way bill before
              trying again. Add the issued reference here.
            </p>
          </>
        )}
      </div>
    </PortalStep>
  );
}

type Reference = Pick<
  PortalRecord,
  "kind" | "number" | "date" | "ack" | "vehicle" | "validThrough" | "movement" | "transport"
>;

function ReferenceData({ record, invoice }: { record: Reference; invoice: Invoice }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-sm wrap-anywhere">{record.number}</p>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
        <span>Issued {displayDate(record.date)}</span>
        {record.ack && <span>Ack. {record.ack}</span>}
        {record.validThrough && <span>Valid through {displayDate(record.validThrough)}</span>}
        {record.kind === "eway" &&
          Object.entries(dispatchFields(record)).map(
            ([label, value]) =>
              value &&
              !(label === "Movement" && record.movement) && (
                <span key={label}>
                  {label} <bdi>{value}</bdi>
                </span>
              ),
          )}
        {record.kind !== "eway" && record.vehicle && (
          <span>
            Vehicle <bdi>{record.vehicle}</bdi>
          </span>
        )}
      </div>
      {record.movement && <MovementSummary addresses={record.movement} invoice={invoice} />}
    </div>
  );
}

type Action = { kind: Kind; record?: PortalRecord };

function InvoiceDetails({ p, invoice }: Details) {
  const [info, setInfo] = useState(false);
  const warnings = portalChecks(invoice);
  const [action, setAction] = useState<Action>();
  const records = (p.books.portalRecords ?? []).filter((r) => r.invoiceId === invoice.id).reverse();
  const history = records.filter((r) => r.inactive);
  const activeIrn = records.find((r) => r.kind === "irn" && !r.inactive);
  const future = invoice.date > indiaDate();
  return (
    <>
      <header className="ac-row">
        <div className="min-w-0 wrap-anywhere">
          <h1>{invoice.number}</h1>
          <small>
            <bdi>{invoice.party.name}</bdi> · {displayDate(invoice.date)} · {money(invoice.total)}
          </small>
        </div>
        <div className="ac-tools">
          <Button variant="outline" aria-expanded={info} onClick={() => setInfo(!info)}>
            <Info /> More info
          </Button>
          <Button variant="outline" onClick={() => p.go({ page: "invoice", id: invoice.id })}>
            View invoice <ArrowUpRight />
          </Button>
        </div>
      </header>
      {info && <PortalGuide close={() => setInfo(false)} />}
      {invoice.status === "issued" && warnings.length > 0 && (
        <details className="portal-warnings">
          <summary className="flex items-center gap-2">
            <TriangleAlert size={15} />
            {warnings.length} {warnings.length === 1 ? "item" : "items"} to review{" "}
            <span className="ml-auto">Show checks</span>
          </summary>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
      {invoice.status === "issued" && action && (
        <ReferenceEditor p={p} invoice={invoice} {...action} close={() => setAction(undefined)} />
      )}
      <div className="portal-layout" hidden={!!action && invoice.status === "issued"}>
        {invoice.status === "void" && (
          <p className="text-muted-foreground">Voided invoice. Reference history is read-only.</p>
        )}
        {invoice.status === "issued" && future && (
          <p className="text-loss">You can add references from {displayDate(invoice.date)}.</p>
        )}
        {invoice.status === "issued" &&
          (["irn", "eway"] as const).map((kind) => {
            const active = records.filter((r) => !r.inactive && r.kind === kind);
            const Icon = kind === "irn" ? FileText : Truck;
            return (
              <section className="portal-panel" key={kind}>
                <header className="ac-row">
                  <h2 className="flex items-center gap-2">
                    <Icon size={17} /> {kind === "irn" ? "E-invoice · IRN" : "E-way bills"}
                    <span className="ac-tag">{active.length}</span>
                  </h2>
                  {(kind === "eway" || !active.length) && (
                    <Button
                      size="compact"
                      disabled={p.busy || !canPost(p.member) || future}
                      onClick={() => setAction({ kind })}
                    >
                      <Plus /> {kind === "irn" ? "Add IRN" : "Add e-way bill"}
                    </Button>
                  )}
                </header>
                {!active.length && (
                  <p className="mt-3 text-muted-foreground">
                    {kind === "irn" ? "No active IRN recorded." : "No active e-way bills recorded."}
                  </p>
                )}
                {kind === "irn" && !records.some((r) => r.kind === "irn") && canPost(p.member) && (
                  <IrnExport
                    p={p}
                    key={p.books.revision}
                    invoice={invoice}
                    seller={p.books.company.taxId}
                    disabled={p.busy || future}
                  />
                )}
                {kind === "eway" && !active.length && activeIrn && !future && (
                  <EwayBill
                    key={JSON.stringify([p.books.company.id, activeIrn.number, p.books.revision])}
                    p={p}
                    invoice={invoice}
                    irn={activeIrn.number}
                  />
                )}
                {active.map((record) => (
                  <div key={record.id} className="portal-entry">
                    <ReferenceData record={record} invoice={invoice} />
                    {kind === "irn" ? (
                      <LiveRequest p={p} invoice={invoice} recorded={record.number} />
                    ) : (
                      <BillChanges
                        key={p.books.revision}
                        p={p}
                        invoice={invoice}
                        number={record.number}
                      />
                    )}
                    <div className="ac-row mt-3">
                      <Copy value={record.number} />
                      <Button
                        variant="ghost-muted"
                        size="sm"
                        disabled={p.busy || !canPost(p.member)}
                        onClick={() => setAction({ kind, record })}
                      >
                        Mark inactive (local only)
                      </Button>
                    </div>
                    {kind === "eway" && (
                      <CancelEway
                        key={JSON.stringify([p.books.company.id, record.number, p.books.revision])}
                        p={p}
                        invoice={invoice}
                        record={record}
                      />
                    )}
                  </div>
                ))}
              </section>
            );
          })}
        {history.length > 0 && (
          <section className="portal-panel">
            <h2 className="flex items-center gap-2">
              <History size={17} /> Inactive history
            </h2>
            {history.map((record) => (
              <div className="portal-entry" key={record.id}>
                <div className="mb-2 flex items-center gap-2">
                  <strong>{kinds[record.kind]}</strong>
                  <span className="portal-inactive">
                    {record.inactive && inactiveLabels[record.inactive]}
                  </span>
                </div>
                <ReferenceData record={record} invoice={invoice} />
                <p className="mt-2">
                  Reason · <bdi>{record.reason}</bdi>
                </p>
              </div>
            ))}
          </section>
        )}
        <small>
          Adding or marking a reference inactive only updates this register. Cancel e-way bill sends
          a live cancellation request to the portal.
        </small>
      </div>
    </>
  );
}

function ReferenceEditor({
  p,
  invoice,
  kind,
  record,
  close,
}: Details & Action & { close: () => void }) {
  const irn = kind === "irn";
  const [date, setDate] = useState(indiaDate);
  const [draft, setDraft] = useState<PortalCommand>();
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const addition = draft?.type === "recordPortal" ? draft : undefined;
  const retirement = draft?.type === "retirePortal" ? draft : undefined;
  const busy = saving || p.busy;

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    setError("");
    if (record) {
      const reason = value("reason");
      if (!reason) return setError("Give a reason for marking this reference inactive.");
      const inactive = value("inactive");
      if (inactive !== "cancelled" && inactive !== "mistake") return setError("Choose a status.");
      setDraft({ type: "retirePortal", id: record.id, inactive, reason });
    } else {
      const number = value("number").toLowerCase();
      const ack = value("ack");
      const validThrough = value("validThrough");
      const vehicle = value("vehicle").toUpperCase();
      if (irn && !/^[0-9a-f]{64}$/.test(number))
        return setError("Enter the full 64-character IRN using digits and letters A–F.");
      if (!irn && !/^[0-9]{12}(?:[0-9]{2})?$/.test(number))
        return setError("Enter an individual e-way bill number with 12 or 14 digits.");
      if (ack && !/^[0-9]{15}$/.test(ack))
        return setError("Enter a 15-digit acknowledgement number or leave it blank.");
      if (vehicle && !/^[A-Z0-9][A-Z0-9 -]{0,19}$/.test(vehicle))
        return setError(
          "Enter up to 20 letters, digits, spaces or hyphens, starting with a letter or digit.",
        );
      setDraft({
        type: "recordPortal",
        invoiceId: invoice.id,
        kind,
        number,
        date,
        ...(ack && { ack }),
        ...(vehicle && { vehicle }),
        ...(validThrough && { validThrough }),
      });
    }
    setReview(true);
  }

  async function confirm() {
    if (!draft || !review || busy) return;
    setSaving(true);
    setError("");
    try {
      await p.save(draft);
      close();
    } catch (cause) {
      setSaving(false);
      setError(cause instanceof Error ? cause.message : "Could not save this reference.");
    }
  }

  const heading = record ? "Mark reference inactive" : irn ? "Add IRN" : "Add e-way bill";
  return (
    <PortalStep
      key={String(review)}
      title={review ? "Review changes" : heading}
      step={review ? "2 of 2 · Confirm local record" : "1 of 2 · Reference details"}
      close={() => {
        if (!saving) close();
      }}
    >
      {" "}
      {error && (
        <p className="mb-3 text-[13px] text-destructive" role="alert">
          {error}
        </p>
      )}
      {review && draft ? (
        <div className="grid gap-4 wrap-anywhere">
          <div>
            <h3 className="mb-1 font-semibold">{kinds[kind]}</h3>
            {record && <ReferenceData record={record} invoice={invoice} />}
            {addition && <ReferenceData record={addition} invoice={invoice} />}
          </div>
          {retirement && (
            <div>
              <strong>{inactiveLabels[retirement.inactive]}</strong>
              <p className="mt-1">
                <bdi>{retirement.reason}</bdi>
              </p>
            </div>
          )}
          <p className="text-[13px] leading-5 text-muted-foreground">
            {record
              ? "This permanently moves the reference to inactive history in Raven. Nothing changes on the portal."
              : "Compare these details with the document issued on the portal. Saved references cannot be edited. Raven only stores a local record."}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              data-initial-focus
              variant="outline"
              disabled={saving}
              onClick={() => {
                setReview(false);
                setError("");
              }}
            >
              Back
            </Button>
            <Button
              variant={record ? "destructive-outline" : "default"}
              disabled={busy}
              onClick={confirm}
            >
              {saving ? "Saving…" : record ? "Confirm inactive" : "Save reference"}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={preview} className="grid gap-4" autoComplete="off">
          {record ? (
            <>
              <ReferenceData record={record} invoice={invoice} />
              <p className="text-[13px] text-muted-foreground">
                Choose cancellation only if it has already happened on the portal. Mark inactive
                changes only this register.
              </p>
              <label className={labelClass}>
                Inactive status
                <ControlSelect
                  name="inactive"
                  aria-required="true"
                  aria-label="Inactive status"
                  defaultValue={retirement?.inactive ?? ""}
                >
                  <option value="">Choose a status</option>
                  <option value="cancelled">Already cancelled on the portal</option>
                  <option value="mistake">Entered by mistake</option>
                </ControlSelect>
              </label>
              <label className={labelClass}>
                Reason
                <Input
                  nativeInput
                  size="lg"
                  name="reason"
                  required
                  maxLength={500}
                  defaultValue={retirement?.reason ?? ""}
                />
              </label>
            </>
          ) : (
            <>
              <p className="text-[13px] text-muted-foreground">
                Enter the details issued by the portal. Saving here sends nothing to the portal.
              </p>
              <label className={labelClass}>
                {irn ? "Invoice reference number (IRN)" : "Individual e-way bill number"}
                <Input
                  nativeInput
                  font="mono"
                  size="lg"
                  name="number"
                  required
                  spellCheck={false}
                  inputMode={irn ? "text" : "numeric"}
                  defaultValue={addition?.number ?? ""}
                  placeholder={irn ? "64 hexadecimal characters" : "12 or 14 digits"}
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelClass}>
                  Issue date
                  <DateField
                    required
                    value={date}
                    min={invoice.date}
                    max={indiaDate()}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </label>
                {irn ? (
                  <label className={labelClass}>
                    Acknowledgement no. (optional)
                    <Input
                      nativeInput
                      name="ack"
                      size="lg"
                      inputMode="numeric"
                      defaultValue={addition?.ack ?? ""}
                      placeholder="15 digits"
                    />
                  </label>
                ) : (
                  <label className={labelClass}>
                    Valid through (optional)
                    <DateField
                      name="validThrough"
                      min={date}
                      defaultValue={addition?.validThrough ?? ""}
                    />
                  </label>
                )}
              </div>
              {!irn && (
                <label className={labelClass}>
                  Vehicle number (optional)
                  <Input
                    nativeInput
                    name="vehicle"
                    size="lg"
                    defaultValue={addition?.vehicle ?? ""}
                  />
                </label>
              )}
            </>
          )}
          <div className="mt-1 flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Review <ArrowRight />
            </Button>
          </div>
        </form>
      )}
    </PortalStep>
  );
}

export function PortalRegister(p: ScreenProps) {
  const invoiceId = p.route.page === "portal" ? p.route.invoiceId : undefined;
  const month = p.route.page === "portal" && p.route.month;
  if (!invoiceId) return <Register {...p} />;
  const hasHistory = p.books.portalRecords?.some((r) => r.invoiceId === invoiceId) ?? false;
  const invoice = p.books.invoices.find(
    (item) => item.id === invoiceId && visibleSale(item, hasHistory),
  );
  const from = p.route.page === "portal" && p.route.generateFrom;
  if (invoice?.status === "issued" && from && !p.member) {
    const active = p.books.portalRecords?.filter((r) => r.invoiceId === invoice.id && !r.inactive);
    const irn = active?.find((r) => r.kind === "irn");
    if (irn && !active?.some((r) => r.kind === "eway")) {
      return (
        <div className="ac portal-register">
          <EwayBill
            key={JSON.stringify([p.books.company.id, irn.number, p.books.revision])}
            invoice={invoice}
            p={p}
            irn={irn.number}
            from={from}
          />
        </div>
      );
    }
  }
  return (
    <div className="ac portal-register">
      <div>
        <InlineButton
          tone="muted"
          onClick={() => p.go({ page: "portal", ...(month && { month }) })}
        >
          <ArrowLeft size={14} /> {title}
        </InlineButton>
      </div>
      {invoice ? (
        <InvoiceDetails key={invoice.id} p={p} invoice={invoice} />
      ) : (
        <div className="ac-empty">
          <h2>Invoice unavailable</h2>
          <p>Choose an issued sales invoice from the register.</p>
        </div>
      )}
    </div>
  );
}
