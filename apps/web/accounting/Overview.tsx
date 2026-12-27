import { RecurringSales } from "./RecurringSales";
import { RegisterSummary } from "./RegisterSummary";
import { ArrowDownLeft, ArrowUpRight, Clock3, FilePenLine } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Bookmark, Columns3, Palette, PanelRight, Plus, ReceiptText, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { displayDate, money, today, type Invoice, type ScreenProps } from "./books";
import { Badge, heading, Initial, panel, status, UnfinishedDocuments } from "./Common";
import { billingDrafts } from "./draftStore";
import { formatPaise, netTotal, outstanding } from "./financialStatements";
import { ControlSelect } from "./ControlSelect";
import { DocumentPreview } from "./DocumentPreview";
import { LedgerExport } from "./LedgerExport";
import { selectRow, type RowSelection, type Selection } from "./registerSelection";
import "./accounts.css";
import { PagedRegister } from "./PagedRegister";
import { ColumnDialog, RegisterTable } from "./RegisterTable";
import { RegisterViewsDialog } from "./RegisterViewsDialog";
import {
  documentColumns,
  readPreferences,
  registerKey,
  serializePreferences,
  statuses,
  type Layout,
  type Preferences,
} from "./registerViews";

export function invoiceMatches(d: Invoice, q: string) {
  return [
    d.number,
    d.reference,
    d.party.name,
    d.party.taxId,
    d.total / 100,
    money(d.total),
    ...(d.credited ? [netTotal(d) / 100, money(netTotal(d))] : []),
    ...d.items.map((i) => i.description),
  ]
    .join(" ")
    .toLowerCase()
    .includes(q.trim().toLowerCase());
}

function documentValue(d: Invoice, id: string) {
  const issued = d.status === "issued";
  switch (id) {
    case "contact":
      return d.party.name;
    case "number":
      return d.number || "Draft";
    case "date":
      return d.date;
    case "due":
      return d.dueDate;
    case "status":
      return status(d);
    case "gstin":
      return d.party.taxId;
    case "reference":
      return d.reference;
    case "subtotal":
      return d.subtotal;
    case "tax":
      return d.tax;
    case "total":
      return d.total;
    case "balance":
      return issued ? outstanding(d) : "";
    case "notes":
      return issued ? (d.credited ?? 0) : "";
    case "paid":
      return issued ? d.paid : "";
    case "net":
      return issued ? netTotal(d) : d.total;
    default:
      return "";
  }
}

function documentCell(d: Invoice, id: string) {
  const issued = d.status === "issued";
  switch (id) {
    case "contact":
      return (
        <span className="flex items-center gap-2.5">
          <Initial name={d.party.name} />
          <bdi className="line-clamp-2 font-medium">{d.party.name}</bdi>
        </span>
      );
    case "date":
      return displayDate(d.date);
    case "due":
      return displayDate(d.dueDate);
    case "status":
      return <Badge doc={d} />;
    case "net":
      return (
        <div className="grid justify-items-end gap-1">
          <strong className="font-semibold">{formatPaise(issued ? netTotal(d) : d.total)}</strong>
          {issued && !!d.credited && (
            <span className="text-xs text-muted-foreground">
              {d.kind === "sale" ? "Credit" : "Debit"} notes · {formatPaise(d.credited)}
            </span>
          )}
          {issued && outstanding(d) > 0 && !!(d.paid || d.credited) && (
            <span className="text-xs text-muted-foreground">{formatPaise(outstanding(d))} due</span>
          )}
        </div>
      );
    default: {
      const value = documentValue(d, id);
      return typeof value === "number" ? formatPaise(value) : <bdi>{value || "—"}</bdi>;
    }
  }
}

type ResultsProps = Layout & {
  rows: Invoice[];
  p: ScreenProps;
  change: (layout: Partial<Layout>) => void;
};

function RegisterResults({
  tools,
  tally,
  ...props
}: ResultsProps & { tools: ReactNode; tally: ReactNode }) {
  const { rows, p, columns } = props;
  const [marked, setMarked] = useState<Selection>(() => ({ ids: new Set() }));
  const checked = marked.ids.size ? rows.filter((row) => marked.ids.has(row.id)) : [];
  const sale = p.route.page === "sales";
  const selection: RowSelection = {
    ids: marked.ids,
    count: checked.length,
    total: rows.length,
    toggle: (id, from) => setMarked((previous) => selectRow(rows, previous, id, from)),
    selectAll: (all) => setMarked({ ids: new Set(all ? rows.map((row) => row.id) : []) }),
  };
  function exportRows() {
    const visible = columns.filter((column) => !column.hidden);
    return [
      visible.map((column) => column.label + (column.numeric ? " (INR)" : "")),
      ...(checked.length ? checked : rows).map((doc) =>
        visible.map((column) => documentValue(doc, column.id)),
      ),
    ];
  }
  return (
    <>
      <div className="rv-toolbar" data-selecting={!!checked.length || undefined}>
        {checked.length ? (
          <>
            <strong role="status">{checked.length} selected</strong>
            <Button variant="ghost-muted" size="compact" onClick={() => selection.selectAll(false)}>
              Clear selection
            </Button>
            <span className="mr-auto text-xs text-muted-foreground">Visible columns</span>
          </>
        ) : (
          <>
            {tally}
            {tools}
          </>
        )}
        <LedgerExport name={sale ? "sales-invoices" : "purchase-bills"} rows={exportRows} />
      </div>
      <PagedRegister rows={rows} label={sale ? "Invoice pages" : "Bill pages"}>
        {(visible) => (
          <DocumentPage key={visible[0]?.id} {...props} rows={visible} selection={selection} />
        )}
      </PagedRegister>
    </>
  );
}

function DocumentPage({
  rows,
  p,
  columns,
  preview,
  change,
  selection,
}: ResultsProps & { selection: RowSelection }) {
  const [selected, select] = useState("");
  const current = preview ? (rows.find((doc) => doc.id === selected) ?? rows[0]) : undefined;
  return (
    <div
      className={
        current
          ? "grid grid-cols-1 items-start gap-3 @min-[740px]:grid-cols-[minmax(0,1fr)_clamp(320px,32%,410px)]"
          : ""
      }
    >
      <RegisterTable
        label={p.route.page === "sales" ? "Sales invoices" : "Purchase bills"}
        rows={rows}
        columns={columns}
        defaults={documentColumns}
        change={(next) => change({ columns: next })}
        selected={current?.id}
        selection={selection}
        activate={(doc) => (preview ? select(doc.id) : p.go({ page: "invoice", id: doc.id }))}
        rowLabel={(doc) => [doc.number || "Draft", doc.party.name, displayDate(doc.date)].join(" ")}
        cell={documentCell}
      />
      {current && (
        <DocumentPreview
          key={current.id}
          doc={current}
          p={p}
          close={() => change({ preview: false })}
        />
      )}
    </div>
  );
}

function loadPreferences(key: string) {
  try {
    return readPreferences(localStorage.getItem(key));
  } catch {
    return readPreferences(null);
  }
}

export function DocumentList(p: ScreenProps) {
  const storageKey = registerKey(p.books.company.id, p.member?.id, p.route.page);
  return <Register key={storageKey} p={p} storageKey={storageKey} />;
}

function Register({ p, storageKey }: { p: ScreenProps; storageKey: string }) {
  const [preferences, setPreferences] = useState(() => loadPreferences(storageKey));
  const [temporary, setTemporary] = useState(false);
  const [dialog, setDialog] = useState<"columns" | "views" | null>(null);
  const { columns, preview, views } = preferences;
  const [month, setMonth] = useState("");
  function change(patch: Partial<Preferences>) {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    try {
      localStorage.setItem(storageKey, serializePreferences(next));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  function clearFilters(filter = "All") {
    choose(filter);
    setMonth("");
    setSearch("");
  }
  const sale = p.route.page === "sales";
  const kind = sale ? "sale" : "purchase";
  const canEditDraft = p.member?.role !== "viewer";
  const [search, setSearch] = useState("");
  const [filter, choose] = useState(
    "filter" in p.route && p.route.filter ? String(p.route.filter) : "All",
  );
  const asOf = today();
  const { all, months, totals } = useMemo(() => {
    const all = p.books.invoices
      .filter((d) => d.kind === kind)
      .reverse()
      .sort((a, b) => b.date.localeCompare(a.date));
    const months = new Set<string>();
    const totals = { open: 0n, overdue: 0n, draft: 0n };
    for (const doc of all) {
      months.add(doc.date.slice(0, 7));
      if (doc.status === "draft") totals.draft += BigInt(doc.total);
      const due = BigInt(outstanding(doc));
      totals.open += due;
      if (due && doc.dueDate < asOf) totals.overdue += due;
    }
    return { all, months: [...months], totals };
  }, [p.books.invoices, kind, asOf]);
  const rows = useMemo(
    () =>
      all.filter(
        (d) =>
          (!month || d.date.startsWith(month)) &&
          (filter === "All" || (filter === "Open" ? outstanding(d) > 0 : status(d) === filter)) &&
          (!search || invoiceMatches(d, search)),
      ),
    [all, filter, month, search],
  );
  const create = () => p.go({ page: "compose", kind });
  const tools = (
    <>
      <Button
        size="sm"
        variant="outline"
        aria-expanded={dialog === "views"}
        onClick={() => setDialog(dialog === "views" ? null : "views")}
      >
        <Bookmark /> Saved views{views.length ? " · " + views.length : ""}
      </Button>
      <Button
        size="sm"
        variant="outline"
        aria-expanded={dialog === "columns"}
        onClick={() => setDialog(dialog === "columns" ? null : "columns")}
      >
        <Columns3 /> Columns
      </Button>
      <Button
        size="sm"
        variant={preview ? "secondary" : "outline"}
        aria-pressed={preview}
        onClick={() => change({ preview: !preview })}
      >
        <PanelRight /> Split preview
      </Button>
    </>
  );
  const tally = (
    <>
      <span role="status" className="mr-auto px-1 text-xs text-muted-foreground tabular-nums">
        {rows.length === all.length ? all.length : rows.length + " of " + all.length}{" "}
        {sale ? (all.length === 1 ? "invoice" : "invoices") : all.length === 1 ? "bill" : "bills"}
      </span>
      {(filter !== "All" || month || search) && rows.length > 0 && (
        <Button size="sm" variant="ghost-muted" onClick={() => clearFilters()}>
          Clear filters
        </Button>
      )}
    </>
  );
  return (
    <section className="rv-register">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className={heading}>{sale ? "Sales invoices" : "Purchase bills"}</h1>
        {canEditDraft && (
          <div className="flex flex-wrap gap-2">
            {!sale && (
              <Button variant="outline" size="lg" onClick={() => p.go({ page: "capture" })}>
                Capture bill from file
              </Button>
            )}
            {sale && <RecurringSales p={p} />}
            {sale && !p.member && (
              <Button variant="outline" size="lg" onClick={() => p.go({ page: "template" })}>
                <Palette />
                Invoice design
              </Button>
            )}
            <Button size="lg" onClick={create}>
              <Plus />
              {sale ? "New invoice" : "New bill"}
            </Button>
          </div>
        )}
      </header>
      {canEditDraft && (
        <UnfinishedDocuments
          entries={billingDrafts.unfinished(p.books.company.id, kind)}
          go={p.go}
        />
      )}
      <RegisterSummary
        label="All document balances"
        items={[
          {
            label: sale ? "To collect" : "To pay",
            value: formatPaise(totals.open),
            icon: sale ? ArrowDownLeft : ArrowUpRight,
            tone: sale ? "mint" : "blue",
            action: () => clearFilters("Open"),
            selected: filter === "Open" && !search && !month,
          },
          {
            label: "Overdue",
            value: formatPaise(totals.overdue),
            icon: Clock3,
            tone: "amber",
            action: () => clearFilters("Overdue"),
            selected: filter === "Overdue" && !search && !month,
          },
          {
            label: "Draft value",
            value: formatPaise(totals.draft),
            icon: FilePenLine,
            tone: "purple",
            action: () => clearFilters("Draft"),
            selected: filter === "Draft" && !search && !month,
          },
        ]}
      />
      <div className="ac-row rv-filters">
        <div className="ac-tabs" role="group" aria-label="Document status">
          {statuses.map((k) => (
            <button key={k} aria-pressed={filter === k} onClick={() => choose(k)}>
              {k}
            </button>
          ))}
        </div>
        <div className="ac-tools">
          <ControlSelect
            aria-label="Document month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          >
            <option value="">All months</option>
            {month && !months.includes(month) && <option value={month}>{month}</option>}
            {months.map((value) => (
              <option key={value} value={value}>
                {new Date(value + "-01T00:00:00").toLocaleDateString("en-IN", {
                  month: "short",
                  year: "numeric",
                })}
              </option>
            ))}
          </ControlSelect>
          <label className="ac-search">
            <Search size={15} />
            <Input
              unstyled
              nativeInput
              type="search"
              aria-label="Find documents"
              placeholder="Name, item or number"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>
      </div>
      {!rows.length && (
        <div className="rv-toolbar">
          {tally}
          {tools}
        </div>
      )}
      {temporary && (
        <p role="status" className="mb-3 text-xs text-loss">
          Storage unavailable. Changes to views and columns will last until you leave this register.
        </p>
      )}
      {dialog === "columns" && (
        <ColumnDialog
          columns={columns}
          defaults={documentColumns}
          change={(next) => change({ columns: next })}
          close={() => setDialog(null)}
        />
      )}
      {dialog === "views" && (
        <RegisterViewsDialog
          current={{ filter, search, month, columns, preview }}
          views={views}
          update={(next) => change({ views: next })}
          apply={(view) => {
            choose(view.filter);
            setSearch(view.search);
            setMonth(view.month);
            change({ columns: view.columns, preview: view.preview });
          }}
          close={() => setDialog(null)}
        />
      )}
      {rows.length ? (
        <RegisterResults
          tools={tools}
          tally={tally}
          key={JSON.stringify([filter, month, search])}
          rows={rows}
          p={p}
          columns={columns}
          preview={preview}
          change={change}
        />
      ) : (
        <div className={panel + " mt-6 grid place-items-center gap-3 px-6 py-14 text-center"}>
          <ReceiptText size={26} className="text-primary" />
          <h2 className="text-lg font-semibold">
            {all.length
              ? "No matching records"
              : !canEditDraft
                ? sale
                  ? "No sales invoices"
                  : "No purchase bills"
                : sale
                  ? "Send your first invoice"
                  : "Record a purchase"}
          </h2>
          {(all.length > 0 || canEditDraft) && (
            <p className="mb-1 text-[13px] text-muted-foreground">
              {all.length
                ? "Try a different month, name or status."
                : "Save a draft and review it before it changes the ledger."}
            </p>
          )}
          {all.length ? (
            <Button variant="outline" onClick={() => clearFilters()}>
              Clear filters
            </Button>
          ) : canEditDraft ? (
            <Button onClick={create}>
              <Plus />
              {sale ? "Create invoice" : "Add bill"}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
