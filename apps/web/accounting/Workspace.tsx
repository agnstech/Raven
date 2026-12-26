import { useRef, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  Download,
  File,
  FileUp,
  Search,
  Trash2,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  exportRows,
  money,
  months,
  signed,
  total,
  transactions,
  type Entry,
  type Month,
  type Snapshot,
  type View,
  visibleEntries,
} from "@t3tools/client-runtime/accounting-demo";
import { Balance } from "./Balance";
import { IconButton, Merchant, Status } from "./Common";

export function fileKey(file: File) {
  return [file.name, file.size, file.lastModified].join("/");
}

function download(rows: Entry[], title: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([exportRows(rows)], { type: "text/csv;charset=utf-8" }));
  link.download = title + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Entries({
  rows,
  invoices,
  inspect,
}: {
  rows: Entry[];
  invoices: boolean;
  inspect: (row: Entry) => void;
}) {
  const columns =
    "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-left @md:grid-cols-[minmax(0,1fr)_70px_90px_100px] @2xl:grid-cols-[minmax(0,1fr)_95px_82px_100px_112px]";
  return (
    <div>
      <div
        className={
          columns + " mt-2 border-b border-border py-2.5 text-xs font-medium text-muted-foreground"
        }
      >
        <span>{invoices ? "Customer" : "Name"}</span>
        <span className="hidden @2xl:block">{invoices ? "Invoice" : "Category"}</span>
        <span className="hidden @md:block">{invoices ? "Due / paid" : "Date"}</span>
        <span className="hidden @md:block">Status</span>
        <span className="text-right">Amount</span>
      </div>
      {rows.map((row) => (
        <button
          key={row.id}
          onClick={() => inspect(row)}
          className={
            columns +
            " group border-b border-[#eff0f4] py-3 text-[13px] last:border-none hover:bg-quiet"
          }
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Merchant row={row} />
            <span className="grid min-w-0 gap-0.5">
              <span className="truncate font-medium group-hover:text-primary">{row.name}</span>
              <span className="text-[11px] text-muted-foreground @md:hidden">
                {row.status} · {row.day} {row.month.slice(0, 3)}
              </span>
            </span>
          </span>
          <span className="hidden text-muted-foreground @2xl:block">
            {invoices ? row.id : row.category}
          </span>
          <span className="hidden text-muted-foreground @md:block">
            {row.day} {row.month.slice(0, 3)}
          </span>
          <span className="hidden @md:block">
            <Status row={row} />
          </span>
          <span
            className={
              "text-right font-semibold tabular-nums " +
              (row.status === "Received" ? "text-gain" : "")
            }
          >
            {invoices ? money(row.amount) : signed(row.amount)}
          </span>
        </button>
      ))}
      {!rows.length && (
        <p className="py-10 text-center text-muted-foreground">
          No matching records. Try a different name or filter.
        </p>
      )}
    </div>
  );
}

function Files({
  files,
  add,
  remove,
}: {
  files: File[];
  add: (files: FileList) => void;
  remove: (file: File) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <section>
      <button
        className="mt-1 flex w-full flex-col items-center gap-3 rounded-2xl border border-dashed border-[#bab6ea] bg-[#f7f6ff] px-4 py-10 hover:bg-secondary"
        onClick={() => picker.current?.click()}
      >
        <FileUp className="text-primary" size={27} />
        <b className="font-semibold">Drop a bill here or choose files</b>
        <span className="text-xs text-muted-foreground">PDF, image or CSV</span>
      </button>
      <input
        type="file"
        accept="application/pdf,image/*,.csv"
        ref={picker}
        hidden
        multiple
        onChange={(e) => {
          if (e.target.files?.length) add(e.target.files);
          e.target.value = "";
        }}
      />
      <p className="my-4 text-[13px] leading-5 text-muted-foreground">
        Files stay in this tab until you refresh. The demo can preview them here. It won’t upload
        them or read their contents into the books.
      </p>
      {files.map((file) => (
        <div className="flex items-center gap-3 border-b border-border py-3" key={fileKey(file)}>
          <File size={18} />
          <span dir="auto" className="min-w-0 flex-1 truncate">
            {file.name}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const type =
                file.type === "application/pdf" || /^image\/(png|jpeg|webp|gif)$/.test(file.type)
                  ? file.type
                  : "text/plain";
              const url = URL.createObjectURL(new Blob([file], { type }));
              window.open(url, "_blank", "noopener,noreferrer");
              window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            }}
          >
            Preview
          </Button>
          <IconButton icon={Trash2} label="Remove file" onClick={() => remove(file)} />
        </div>
      ))}
    </section>
  );
}

export function Workspace({
  books,
  view,
  show,
  setMonth,
  inspect,
  files,
  add,
  remove,
}: {
  books: Snapshot;
  view: View;
  show: (view: View) => void;
  setMonth: (month: Month) => void;
  inspect: (row: Entry) => void;
  files: File[];
  add: (files: FileList) => void;
  remove: (file: File) => void;
}) {
  const [search, setSearch] = useState("");
  const invoices = view.page === "Invoices";
  const home = view.page === "Overview";
  const rows = visibleEntries(books, view, search);
  const filters = invoices
    ? (["All", "Overdue"] as const)
    : (["All", "Money in", "Money out"] as const);
  return (
    <div className="@container h-full overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto max-w-[1150px] px-2 py-5 @lg:px-4 @3xl:px-6 @3xl:pt-7">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-[21px] font-semibold tracking-[-.04em] @lg:text-[23px]">
            {view.page}
          </h1>
          {view.page !== "Files" && (
            <div className="flex items-center gap-2">
              <label className="relative inline-flex h-8 items-center gap-2 rounded-[9px] border border-input bg-white px-2.5 text-[13px] font-medium shadow-xs/5 hover:bg-quiet has-focus-visible:ring-2 has-focus-visible:ring-ring">
                <CalendarDays size={15} className="hidden text-muted-foreground @xs:block" />
                <span className="hidden @xs:inline">{books.month} 2026</span>
                <span className="@xs:hidden">{books.month.slice(0, 3)} 2026</span>
                <ChevronDown size={14} />
                <select
                  aria-label="Month"
                  value={books.month}
                  className="absolute inset-0 size-full opacity-0"
                  onChange={(e) => setMonth(e.target.value as Month)}
                >
                  {months.map((month) => (
                    <option key={month} value={month}>
                      {month}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="outline"
                size="icon"
                disabled={!rows.length}
                aria-label="Export CSV"
                onClick={() => download(rows, view.page + "-" + books.month)}
              >
                <Download />
              </Button>
            </div>
          )}
        </header>
        {view.page === "Files" ? (
          <Files files={files} add={add} remove={remove} />
        ) : home ? (
          <>
            <Balance books={books} show={show} />
            <section className="mt-6">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-semibold tracking-[-.03em]">Recent transactions</h2>
                <button
                  className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] font-medium text-primary hover:bg-secondary"
                  onClick={() => show(transactions)}
                >
                  View all <ArrowRight size={14} />
                </button>
              </div>
              <Entries rows={rows.slice(0, 6)} invoices={false} inspect={inspect} />
            </section>
          </>
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-quiet p-4">
              <div>
                <p className="text-[13px] text-muted-foreground">
                  {view.day ? view.day + " " + books.month + " · " : ""}
                  {invoices
                    ? view.filter === "Overdue"
                      ? "Past due"
                      : "Total invoiced"
                    : view.filter === "All"
                      ? "Net cash flow"
                      : view.filter}{" "}
                  · {rows.length} {rows.length === 1 ? "record" : "records"}
                </p>
                <span className="text-2xl font-semibold tracking-tight">
                  {!invoices && view.filter === "All" ? signed(total(rows)) : money(total(rows))}
                </span>
              </div>
              {view.filter === "Overdue" && rows.length > 0 && !search && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => show({ ...view, reminderId: "first" })}
                >
                  Draft reminders
                </Button>
              )}
              {view.day && (
                <Button size="sm" variant="outline" onClick={() => show(transactions)}>
                  Show full month
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-[10px] bg-quiet p-1">
                {filters.map((filter) => (
                  <button
                    key={filter}
                    aria-pressed={filter === view.filter}
                    className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-muted-foreground aria-pressed:bg-white aria-pressed:text-foreground aria-pressed:shadow-panel"
                    onClick={() => show({ page: view.page, filter })}
                  >
                    {filter}
                    {filter === "Overdue" && " (" + books.due.length + ")"}
                  </button>
                ))}
              </div>
              <div className="flex max-w-full items-center gap-1 text-[13px] text-muted-foreground">
                <Search size={16} />
                <Input
                  nativeInput
                  type="search"
                  placeholder="Find a record"
                  aria-label="Find a record"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            <Entries rows={rows} invoices={invoices} inspect={inspect} />
          </>
        )}
      </div>
    </div>
  );
}
