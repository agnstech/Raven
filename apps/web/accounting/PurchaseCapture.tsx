import {
  createContext,
  useContext,
  type ComponentProps,
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowLeft, FileUp, Plus, Sparkles, Trash2, ZoomIn } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { money, type Books, type DocumentInput, type ScreenProps } from "./books";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { DateField } from "./DateField";
import { ImageApproval, prepareReference, type Reference } from "./InvoiceStyleGuide";
import {
  captureAmounts,
  captureDraft,
  suggestedBillMode,
  checkedCaptureDraft,
  checkPrintedGst,
  matchCaptureSupplier,
  type Capture,
} from "./purchaseCapture.ts";
import { inspectGstin } from "./gstin";
import { stockMatches, type StockItem } from "./inventory";
import { parseCsvTable } from "./contactImport";
import { billSheetHeaders, captureFromSheet } from "./billSheet";
import { useLineEntry } from "./useLineEntry";
import { checkPurchaseFiles } from "./purchaseBatch";
import "./billing.css";
import "./purchaseCapture.css";

const blankLine = { description: "", hsn: "", unit: "", quantity: "", rate: "", tax: "" };
const blankBill: Capture = {
  supplier: "",
  reference: "",
  date: "",
  dueDate: "",
  total: "",
  items: [blankLine],
};
type BillImage = Reference & { file: File };
type BillSheet = { name: string; rows: string[][]; otherSheets?: boolean };

const SheetPreview = memo(function SheetPreview({ sheet }: { sheet: BillSheet }) {
  const [selected, setSelected] = useState<number>();
  const source = selected === undefined ? undefined : sheet.rows[selected];
  const headers =
    selected &&
    sheet.rows[0]?.some((value) => /^(description|item|particulars)$/i.test(value.trim()))
      ? sheet.rows[0]
      : undefined;
  return (
    <>
      <div
        className="capture-sheet"
        tabIndex={0}
        role="region"
        aria-label="Original worksheet values"
      >
        <table>
          <caption>{sheet.name} · Select a row number to inspect all columns</caption>
          <tbody>
            {Array.from(sheet.rows.entries(), ([i, row]) => (
              <tr key={i}>
                <th scope="row">
                  <button
                    className="bl-link"
                    type="button"
                    aria-label={"Inspect row " + (i + 1)}
                    onClick={() => setSelected(i)}
                  >
                    {i + 1}
                  </button>
                </th>
                {Array.from(row.entries(), ([j, value]) => (
                  <td key={j} dir="auto">
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {source && selected !== undefined && (
        <CapturePanel
          title={sheet.name + " · Row " + (selected + 1)}
          close={() => setSelected(undefined)}
        >
          <dl className="my-4 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2">
            {Array.from(source.entries(), ([j, value]) => (
              <div key={j} className="contents">
                <dt className="text-muted-foreground wrap-anywhere">
                  {headers?.[j] ||
                    "Column " + (j < 26 ? "" : "A") + String.fromCharCode(65 + (j % 26))}
                </dt>
                <dd dir="auto" className="min-w-0 wrap-anywhere">
                  {value || "—"}
                </dd>
              </div>
            ))}
          </dl>
          {!source.length && <p className="bl-hint my-4">Empty row</p>}
          <div className="bl-row">
            <Button
              variant="outline"
              disabled={selected === 0}
              onClick={() => setSelected(selected - 1)}
            >
              Previous row
            </Button>
            <Button
              variant="outline"
              disabled={selected === sheet.rows.length - 1}
              onClick={() => setSelected(selected + 1)}
            >
              Next row
            </Button>
          </div>
        </CapturePanel>
      )}
    </>
  );
});

function LocalImage({ file, alt }: { file: Blob; alt: string }) {
  const show = useCallback(
    (element: HTMLImageElement | null) => {
      if (!element) return;
      const url = URL.createObjectURL(file);
      element.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );
  return <img className="mx-auto max-w-none" ref={show} alt={alt} />;
}

export function PurchaseCapture(p: ScreenProps) {
  return p.member?.role === "viewer" ? null : <DesktopCapture {...p} />;
}

type Batch = {
  file: File;
  position: number;
  count: number;
  saved: number;
  finish: (saved: boolean) => void;
};

function DesktopCapture(p: ScreenProps) {
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof checkPurchaseFiles>>>([]);
  const [results, setResults] = useState<boolean[]>([]);
  const ready = entries.filter((entry) => !entry.problem);
  const current = ready[results.length];
  const saved = results.filter(Boolean).length;
  if (!entries.length) return <CaptureBill {...p} onBatch={setEntries} />;
  return (
    <>
      {entries.length !== ready.length && (
        <details className="capture-batch" open>
          <summary>{entries.length - ready.length} files excluded during local checks</summary>
          <ol className="max-h-32 overflow-auto">
            {entries.map(
              ({ id, file, problem }) =>
                problem && (
                  <li key={id}>
                    {id}. <bdi>{file.name}</bdi> · {problem}
                  </li>
                ),
            )}
          </ol>
        </details>
      )}
      {current ? (
        <CaptureBill
          key={results.length}
          {...p}
          batch={{
            file: current.file,
            position: results.length + 1,
            count: ready.length,
            saved,
            finish: (ok) => setResults([...results, ok]),
          }}
        />
      ) : (
        <section className="capture-batch">
          <h2 role="status">
            Batch complete · {saved} drafts saved · {results.length - saved} skipped ·{" "}
            {entries.length - ready.length} excluded
          </h2>
          <ol>
            {ready.map(({ id, file }, i) => (
              <li key={id}>
                <bdi>{file.name}</bdi> · {results[i] ? "Draft saved" : "Skipped"}
              </li>
            ))}
          </ol>
          <div className="bl-row">
            <Button
              variant="outline"
              onClick={() => {
                setEntries([]);
                setResults([]);
              }}
            >
              Choose more bills
            </Button>
            <Button onClick={() => p.go({ page: "purchases" })}>View purchases</Button>
          </div>
        </section>
      )}
    </>
  );
}

type ChatUpload = {
  file: File;
  automatic: boolean;
  close: () => void;
  saved: (
    next: Books,
    expected: DocumentInput,
    source: "Spreadsheet" | "Image" | "Manual",
    automatic: boolean,
    elapsed: number,
  ) => void;
};
export function CaptureBill(
  p: ScreenProps & {
    chatUpload?: ChatUpload;
    batch?: Batch;
    onBatch?: (entries: Awaited<ReturnType<typeof checkPurchaseFiles>>) => void;
  },
) {
  const batch = p.batch;
  const chat = p.chatUpload;
  const processing = useRef(0);
  const started = useRef(0);
  const [reviewReason, reason] = useState("");
  const [source, origin] = useState<"Spreadsheet" | "Image" | "Manual">("Manual");
  const autoSaving = useRef(false);
  const canUseModel = !p.member;
  const [images, setImages] = useState<BillImage[]>([]);
  const [sheets, setSheets] = useState<BillSheet[]>([]);
  const [sheetIndex, selectSheet] = useState(0);
  const sheet = sheets[sheetIndex];
  const [pdf, setPdf] = useState<{ file: File; thumbnails: (Blob | null)[] }>();
  const [pages, setPages] = useState<number[]>([]);
  const job = useRef<AbortController | null>(null);
  const startUpload = useEffectEvent(() => {
    if (chat) void open(chat.file, true);
    else if (batch) void open(batch.file);
  });
  useEffect(() => {
    startUpload();
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, []);
  const image = images[0];
  const [reading, setReading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [choice, choose] = useState({ provider: "", model: "" });
  const [generating, setGenerating] = useState(false);
  const [error, fail] = useState("");
  const [bill, setBill] = useState<Capture>();
  const [skip, setSkip] = useState(false);
  const [discard, setDiscard] = useState(false);

  function clear() {
    reason("");
    setSheets([]);
    selectSheet(0);
    setImages([]);
    setPdf(undefined);
    setPages([]);
    fail("");
  }
  async function prepare(work: (signal: AbortSignal) => Promise<void>) {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setReading(true);
    started.current = Date.now();
    fail("");
    try {
      await work(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof Error ? e.message : "Couldn’t open the bill.");
    } finally {
      if (job.current === controller) {
        processing.current += Date.now() - started.current;
        job.current = null;
        setReading(false);
      }
    }
  }
  async function readSheets(workbook: BillSheet[], initial: boolean) {
    setSheets(workbook);
    if (!chat || workbook.length !== 1) return;
    const first = workbook[0]!;
    if (initial && chat.automatic) {
      try {
        if (first.otherSheets)
          throw new Error(
            "The workbook has additional worksheets. Review this sheet before saving.",
          );
        await prepareDraft(captureFromSheet(first.rows, true), "Spreadsheet", true);
        return;
      } catch (e) {
        reason(e instanceof Error ? e.message : "Review the spreadsheet before saving.");
      }
    }
    await prepareDraft(captureFromSheet(first.rows), "Spreadsheet", false);
  }
  async function prepareDraft(data: Capture, kind: "Spreadsheet" | "Image", automatic: boolean) {
    origin(kind);
    if (automatic && chat?.automatic && !p.member) {
      try {
        const invoice = checkedCaptureDraft(p.books, data);
        autoSaving.current = true;
        const next = await p.save({ type: "saveInvoice", invoice, issue: false });
        chat.saved(next, invoice, kind, true, processing.current + Date.now() - started.current);
        return;
      } catch (e) {
        reason(e instanceof Error ? e.message : "Check the purchases register before retrying.");
      } finally {
        autoSaving.current = false;
      }
    }
    setBill(data);
  }
  function open(file: File, initial = false) {
    clear();
    return prepare(async (signal) => {
      if (!file.size || file.size > 12_000_000)
        throw new Error("Choose a PDF, PNG or JPEG up to 12 MB.");
      if (/\.(xlsx|csv)$/i.test(file.name)) {
        if (file.size > 2_000_000) throw new Error("Choose an XLSX or CSV file up to 2 MB.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        signal.throwIfAborted();
        if (/\.csv$/i.test(file.name)) {
          const source = new TextDecoder().decode(bytes);
          if (source.includes("\uFFFD")) throw new Error("Save the spreadsheet as UTF-8 CSV.");
          const { headers, rows } = parseCsvTable(source, 199, 40);
          await readSheets(
            [{ name: file.name, rows: [headers, ...rows.map((row) => row.cells)] }],
            initial,
          );
        } else {
          const { readBillWorkbook } = await import("./billWorkbook");
          signal.throwIfAborted();
          const workbook = await readBillWorkbook(bytes);
          if (!signal.aborted) await readSheets(workbook, initial);
        }
      } else if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        if ((await file.slice(0, 5).text()) !== "%PDF-")
          throw new Error("This file doesn’t look like a PDF.");
        const { pdfThumbnails } = await import("./billPdf");
        const thumbnails = await pdfThumbnails(file, signal);
        if (signal.aborted) return;
        setPdf({ file, thumbnails });
        setPages(thumbnails.length === 1 && thumbnails[0] ? [1] : []);
        if (chat && canUseModel && thumbnails.length === 1 && thumbnails[0]) {
          const { preparePdfPages } = await import("./billPdf");
          const selected = await preparePdfPages(file, [1], signal);
          if (signal.aborted) return;
          setImages(selected);
          setSharing(true);
        }
      } else {
        const reference = await prepareReference(file);
        if (!signal.aborted) {
          setImages([{ ...reference, file }]);
          if (chat && canUseModel) setSharing(true);
        }
      }
    });
  }
  function begin(share: boolean) {
    if (share && !canUseModel) return;
    return prepare(async (signal) => {
      if (pdf && !image) {
        const { preparePdfPages } = await import("./billPdf");
        const selected = await preparePdfPages(pdf.file, pages, signal);
        if (signal.aborted) return;
        setImages(selected);
      }
      if (share) setSharing(true);
      else {
        origin("Manual");
        setBill(blankBill);
      }
    });
  }
  const back = () => (chat ? chat.close() : p.go({ page: "purchases" }));
  function leave() {
    if (p.busy || autoSaving.current) return;
    if (bill) setDiscard(true);
    else back();
  }
  const content = (
    <div className="bl-root">
      {!chat && (
        <header className="bl-head">
          <button
            className="bl-link"
            disabled={p.busy || generating}
            onClick={() => (bill || batch ? setDiscard(true) : back())}
          >
            <ArrowLeft size={14} /> Purchases
          </button>
          <h1>{bill ? "Review supplier bill" : "Capture a bill"}</h1>
          <p className="bl-hint">
            {p.books.company.name} ·{" "}
            {bill
              ? "Check every field against the supplier bill before saving."
              : "Choose up to 50 files. Use one INR bill per file, up to 50 lines each."}
          </p>
        </header>
      )}
      {batch && (
        <section className="capture-batch">
          <div className="bl-row">
            <strong role="status">
              Bill {batch.position} of {batch.count} · <bdi>{batch.file.name}</bdi>
            </strong>
            <Button
              variant="outline"
              disabled={reading || generating || p.busy}
              onClick={() => (bill ? setSkip(true) : batch.finish(false))}
            >
              Skip file
            </Button>
          </div>
          <p className="bl-hint">
            {batch.saved} drafts saved · {batch.position - 1 - batch.saved} skipped. Review each
            file separately. Leaving clears the remaining queue.
          </p>
        </section>
      )}
      {skip && batch && (
        <CapturePanel title="Skip this file?" close={() => setSkip(false)}>
          <p>Your edits to this bill will be lost.</p>
          <Button onClick={() => batch.finish(false)}>Discard edits and skip</Button>
        </CapturePanel>
      )}
      {discard && (
        <CapturePanel title="Discard this review?" close={() => setDiscard(false)}>
          <p className="mb-4">
            {batch
              ? "Unsaved edits and remaining files will be cleared. Saved drafts will remain in Purchases."
              : "The file and your edits will be cleared from this review. No bill has been saved."}
          </p>
          <div className="bl-row">
            <Button variant="outline" onClick={() => setDiscard(false)}>
              Keep reviewing
            </Button>
            <Button onClick={back}>Discard</Button>
          </div>
        </CapturePanel>
      )}
      <div inert={discard && !!chat}>
        {(sheet || image) && bill ? (
          <Review
            p={p}
            images={images}
            sheet={sheet}
            initial={bill}
            reason={reviewReason}
            onSaved={
              chat
                ? (next, invoice, elapsed) =>
                    chat.saved(next, invoice, source, false, processing.current + elapsed)
                : batch
                  ? () => batch.finish(true)
                  : undefined
            }
          />
        ) : (
          <section className="bl-form bl-guide mx-auto grid max-w-xl grid-cols-1 gap-4">
            {canUseModel && image && sharing ? (
              <ImageApproval
                mode="capture"
                additionalImages={images.slice(1)}
                {...{ image, choice, choose, generating }}
                setGenerating={(value) => {
                  if (value) started.current = Date.now();
                  else processing.current += Date.now() - started.current;
                  setGenerating(value);
                }}
                saving={p.busy && generating}
                allowDraft={!!chat?.automatic && (!pdf || pdf.thumbnails.length === 1)}
                apply={(value, auto) => prepareDraft(value, "Image", auto)}
                back={() => setSharing(false)}
              />
            ) : (
              <>
                {chat ? (
                  reading && <p role="status">Reading file on this device&hellip;</p>
                ) : batch ? (
                  reading ? (
                    <p role="status">Reading file on this device…</p>
                  ) : image && !pdf ? (
                    <img className="max-h-64 mx-auto" src={image.url} alt="Selected bill" />
                  ) : null
                ) : (
                  <label className="bl-upload">
                    <input
                      type="file"
                      multiple={!!p.onBatch}
                      className="sr-only"
                      accept="application/pdf,.pdf,image/png,image/jpeg,.xlsx,.csv"
                      disabled={reading}
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? []);
                        e.target.value = "";
                        if (files.length > 1 && p.onBatch) {
                          clear();
                          void prepare(async (signal) => {
                            const entries = await checkPurchaseFiles(files, signal);
                            if (!signal.aborted) p.onBatch?.(entries);
                          });
                        } else if (files[0]) void open(files[0]);
                      }}
                    />
                    {image && !pdf ? (
                      <img src={image.url} alt="Selected bill" />
                    ) : (
                      <FileUp size={26} />
                    )}
                    <span>
                      {reading
                        ? p.busy
                          ? "Saving purchase draft…"
                          : "Reading file on this device…"
                        : image || pdf || sheet
                          ? "Replace file"
                          : "Choose bills"}
                    </span>
                    <span className="bl-hint">PDF, PNG or JPEG · Up to 12 MB</span>
                    <span className="bl-hint">Excel (.xlsx) or CSV · Up to 2 MB</span>
                  </label>
                )}
                {!batch && !image && !pdf && !reading && !sheet && (
                  <div className="grid gap-2">
                    <p className="bl-hint">
                      For spreadsheets, use one bill per sheet with Description, Qty and Rate
                      columns. Paste values only. Store bill numbers and HSN/SAC as text to keep
                      leading zeros.
                    </p>
                    <a
                      className="bl-link w-fit"
                      download="Raven-purchase-bill.csv"
                      href={
                        "data:text/csv;charset=utf-8," +
                        encodeURIComponent("\uFEFF" + billSheetHeaders.join(",") + "\r\n")
                      }
                    >
                      Download CSV template
                    </a>
                  </div>
                )}
                {sheet && (
                  <>
                    {sheets.length > 1 && (
                      <label>
                        Worksheet
                        <ControlSelect
                          value={sheetIndex}
                          onChange={(e) => {
                            selectSheet(Number(e.target.value));
                            fail("");
                          }}
                        >
                          {sheets.map((entry, i) => (
                            <option key={entry.name} value={i}>
                              {entry.name}
                            </option>
                          ))}
                        </ControlSelect>
                      </label>
                    )}
                    <SheetPreview sheet={sheet} />
                  </>
                )}
                {pdf && (
                  <fieldset className="grid min-w-0 gap-3" disabled={reading}>
                    <legend className="mb-1 font-medium">Select pages from one bill</legend>
                    <div className="bl-hint">
                      Choose up to five pages in this PDF, including the printed total. Pages stay
                      in document order.
                    </div>
                    <div className="capture-pages">
                      {pdf.thumbnails.map((blob, i) => {
                        const number = i + 1;
                        const checked = pages.includes(number);
                        return (
                          <label key={number} data-selected={checked}>
                            {blob ? (
                              <LocalImage file={blob} alt="" />
                            ) : (
                              <span className="bl-hint">Unavailable</span>
                            )}
                            <span>
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!blob || (!checked && pages.length >= 5)}
                                onChange={() => {
                                  setImages([]);
                                  fail("");
                                  setPages(
                                    checked
                                      ? pages.filter((n) => n !== number)
                                      : [...pages, number].sort((a, b) => a - b),
                                  );
                                }}
                              />{" "}
                              Page {number}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {pdf.thumbnails.includes(null) && (
                      <p role="alert">
                        Some pages are blank or unreadable. If they belong to this bill, replace the
                        file with a clearer copy. Keep each scanned image under 32 megapixels.
                      </p>
                    )}
                    <p role="status" className="bl-hint">
                      {pages.length ? "Selected pages · " + pages.join(", ") : "No pages selected"}
                    </p>
                  </fieldset>
                )}
                {reading ? (
                  <Button
                    variant="outline"
                    disabled={p.busy}
                    onClick={() => {
                      job.current?.abort();
                      job.current = null;
                      setReading(false);
                      if (batch) batch.finish(false);
                    }}
                  >
                    {batch ? "Cancel and skip" : "Cancel"}
                  </Button>
                ) : (
                  !batch &&
                  (image || pdf || sheet) && (
                    <button type="button" className="bl-link" onClick={chat ? leave : clear}>
                      Remove file
                    </button>
                  )
                )}
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                {sheet ? (
                  <>
                    <p className="bl-hint">
                      Raven reads this sheet on your device. Check every field and the printed total
                      before saving a draft.
                    </p>
                    <Button
                      onClick={() =>
                        void prepare(async () => {
                          origin("Spreadsheet");
                          setBill(captureFromSheet(sheet.rows));
                        })
                      }
                    >
                      Review bill
                    </Button>
                  </>
                ) : (
                  <>
                    <p className="bl-hint">
                      {canUseModel
                        ? "Manual entry keeps the file on this device. For AI capture, review the JPEG previews and approve sharing with a model. Raven never sends the PDF itself."
                        : "Enter the bill details manually. The file stays on this device."}
                    </p>
                    <div className="bl-row">
                      <Button
                        variant="outline"
                        disabled={reading || (!image && !pages.length)}
                        onClick={() => void begin(false)}
                      >
                        Enter manually
                      </Button>
                      {canUseModel && (
                        <Button
                          disabled={reading || (!image && !pages.length)}
                          onClick={() => void begin(true)}
                        >
                          <Sparkles /> Review & choose model
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
  if (!chat) return content;
  return (
    <InlineReview.Provider value>
      <section className="capture-chat">
        <header>
          <h3>
            {bill ? "Review supplier bill" : "Prepare supplier bill"} &middot;{" "}
            {p.books.company.name}
          </h3>
          <Button variant="outline" disabled={p.busy || generating || reading} onClick={leave}>
            Cancel
          </Button>
        </header>
        {content}
      </section>
    </InlineReview.Provider>
  );
}

const InlineReview = createContext(false);
function CapturePanel(props: ComponentProps<typeof Modal>) {
  const inline = useContext(InlineReview);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" });
  }, []);
  if (!inline) return <Modal {...props} />;
  return (
    <section className="capture-chat" ref={panel}>
      <header>
        <h3>{props.title}</h3>
        <button type="button" onClick={props.close}>
          Close
        </button>
      </header>
      {props.children}
    </section>
  );
}

function StockPicker({
  stock,
  number,
  description,
  choose,
  close,
}: {
  stock: StockItem[];
  number: number;
  description: string;
  choose: (id: string) => void;
  close: () => void;
}) {
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const pageSize = 50;
  const query = search.trim().toLowerCase();
  const matches = useMemo(
    () => (query ? stock.filter((item) => stockMatches(item, query)) : stock),
    [query, stock],
  );
  return (
    <CapturePanel title={`Link stock to line ${number}`} close={close}>
      <p className="mb-3 line-clamp-2 text-sm wrap-anywhere">{description}</p>
      <Input
        aria-label="Search stock"
        placeholder="Search by SKU, name or HSN/SAC"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setOffset(0);
        }}
      />
      <div key={offset} className="mt-3 max-h-[42dvh] divide-y divide-border overflow-y-auto">
        {matches.slice(offset, offset + pageSize).map((item) => (
          <button
            type="button"
            key={item.id}
            className="grid w-full gap-1 rounded-md p-2 text-left text-sm wrap-anywhere hover:bg-muted"
            onClick={() => choose(item.id)}
          >
            <strong>{item.name}</strong>
            <span className="text-xs text-muted-foreground">
              {item.sku} · {item.unit}
              {item.hsn && " · HSN/SAC " + item.hsn}
            </span>
          </button>
        ))}
      </div>
      {!matches.length && <p role="status">No matching stock items.</p>}
      {matches.length > pageSize && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!offset}
            onClick={() => setOffset(offset - pageSize)}
          >
            Previous
          </Button>
          <span role="status" className="text-xs text-muted-foreground">
            {offset + 1}–{Math.min(matches.length, offset + pageSize)} of {matches.length}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={offset + pageSize >= matches.length}
            onClick={() => setOffset(offset + pageSize)}
          >
            Next
          </Button>
        </div>
      )}
    </CapturePanel>
  );
}

function Review({
  p,
  images,
  initial,
  sheet,
  reason,
  onSaved,
}: {
  reason?: string;
  onSaved: ((next: Books, invoice: DocumentInput, elapsed: number) => void) | undefined;
  p: ScreenProps;
  images: BillImage[];
  initial: Capture;
  sheet: BillSheet | undefined;
}) {
  const [index, showPage] = useState(0);
  const image = images[index];
  const [bill, setBill] = useState(() => ({
    ...initial,
    items: initial.items.map((item, key) => ({ ...item, key, stockId: "" })),
  }));
  const [picking, setPicking] = useState<number>();
  const stock = useMemo(
    () => new Map(p.books.stockItems.map((item) => [item.id, item])),
    [p.books.stockItems],
  );
  const [zoom, setZoom] = useState(false);
  const [partyId, setParty] = useState(() => matchCaptureSupplier(p.books.parties, initial));
  const [mode, setMode] = useState<NonNullable<DocumentInput["taxMode"]> | "">(() =>
    suggestedBillMode(initial),
  );
  const [error, fail] = useState("");
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const suppliers = p.books.parties.filter(
    (party) => party.role === "supplier" || party.role === "both",
  );
  const canAddContact = !p.member || p.member.role === "accountant";
  const supplier = suppliers.find((party) => party.id === partyId);
  const printed = bill.supplierGstin?.trim().toUpperCase() ?? "";
  const gstin = inspectGstin(printed);
  const conflict = !!printed && supplier && supplier.taxId.trim().toUpperCase() !== printed;
  function update(patch: Partial<typeof bill>) {
    fail("");
    setBill({ ...bill, ...patch });
  }
  function linkStock(index: number, stockId: string) {
    update({ items: bill.items.map((line, i) => (i === index ? { ...line, stockId } : line)) });
    setPicking(undefined);
  }
  const lines = useLineEntry(bill.items.length, () => {
    if (bill.items.length < 50)
      update({
        items: [...bill.items, { ...blankLine, key: bill.items.at(-1)!.key + 1, stockId: "" }],
      });
  });
  let amounts;
  try {
    amounts = captureAmounts(bill.items, bill.total);
  } catch {
    // Incomplete fields have no reliable total.
  }
  const components = checkPrintedGst(bill, mode, amounts?.tax);
  const gstError =
    mode === "none" && amounts?.items.some((item) => item.taxBps)
      ? "Check the GST treatment. Some lines include GST."
      : components.find((row) => row.error)?.error;
  const gstSupplied = components.some((row) => row.supplied);
  async function save() {
    if (p.busy) return;
    const started = Date.now();
    try {
      const items = bill.items.map(({ key: _key, stockId: _stockId, ...item }) => item);
      const invoice = captureDraft(
        p.books,
        { ...bill, items },
        partyId,
        mode,
        bill.items.map((item) => item.stockId),
      );
      const next = await p.save({ type: "saveInvoice", invoice, issue: false });
      if (onSaved) {
        onSaved(next, invoice, Date.now() - started);
        return;
      }
      const draft = next.invoices.findLast(
        (doc) =>
          doc.kind === "purchase" &&
          doc.status === "draft" &&
          doc.partyId === invoice.partyId &&
          doc.reference === invoice.reference &&
          doc.date === invoice.date,
      );
      p.go(draft ? { page: "compose", kind: "purchase", id: draft.id } : { page: "purchases" });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Couldn’t save the bill.");
    }
  }

  return (
    <div className="capture-review">
      <aside>
        {sheet && <SheetPreview sheet={sheet} />}
        {images.length > 1 && (
          <div role="group" aria-label="Bill pages" className="mb-2 flex flex-wrap gap-1">
            {images.map((page, n) => (
              <Button
                type="button"
                size="compact"
                variant={n === index ? "default" : "outline"}
                key={page.pageNumber}
                aria-pressed={n === index}
                onClick={() => showPage(n)}
              >
                Page {page.pageNumber}
              </Button>
            ))}
          </div>
        )}
        {image && (
          <button className="bl-reference w-full" type="button" onClick={() => setZoom(true)}>
            <img src={image.url} alt="Supplier bill" />
            <span>
              <ZoomIn size={14} />{" "}
              {image.pageNumber ? "Inspect page " + image.pageNumber : "Inspect original bill"}
            </span>
          </button>
        )}
        {image && zoom && (
          <CapturePanel title="Supplier bill" wide close={() => setZoom(false)}>
            <div className="scrollbar-gutter-both max-h-[68dvh] overflow-auto">
              <LocalImage file={image.file} alt="Full-size supplier bill" />
            </div>
          </CapturePanel>
        )}
        <p className="bl-hint mt-3">Leaving this review clears the file and any unsaved edits.</p>
      </aside>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset className="bl-form grid gap-4" disabled={p.busy}>
          {reason && (
            <p className="bl-hint" role="status">
              Auto-save paused · {reason}
            </p>
          )}
          {bill.supplier && (
            <p className="bl-hint">
              Supplier on bill · <strong dir="auto">{bill.supplier}</strong>
            </p>
          )}
          <div className="capture-fields">
            <label>
              Supplier GSTIN on bill
              <Input
                value={bill.supplierGstin ?? ""}
                placeholder="If printed"
                maxLength={64}
                onChange={(e) => {
                  const supplierGstin = e.target.value.toUpperCase();
                  update({ supplierGstin });
                  if (!partyId)
                    setParty(matchCaptureSupplier(suppliers, { ...bill, supplierGstin }));
                }}
              />
            </label>
            <div>
              <div className="bl-row">
                <label htmlFor="capture-party">Supplier</label>
                {canAddContact && (
                  <button
                    type="button"
                    className="bl-link"
                    onClick={() =>
                      p.editParty(
                        undefined,
                        (party) => {
                          setParty(party.id);
                          fail("");
                        },
                        "supplier",
                      )
                    }
                  >
                    <Plus size={13} /> Add contact
                  </button>
                )}
              </div>
              <ControlSelect
                id="capture-party"
                value={partyId}
                disabled={p.busy}
                onChange={(e) => {
                  setParty(e.target.value);
                  fail("");
                }}
              >
                <option value="">Select supplier</option>
                {suppliers.map((party) => (
                  <option key={party.id} value={party.id}>
                    {party.name}
                    {party.taxId ? " · " + party.taxId : ""}
                  </option>
                ))}
              </ControlSelect>
            </div>
            <label>
              Supplier bill number
              <Input
                required
                maxLength={200}
                value={bill.reference}
                onChange={(e) => update({ reference: e.target.value })}
              />
            </label>
            <label>
              Bill date
              <DateField
                required
                value={bill.date}
                onChange={(e) => update({ date: e.target.value })}
              />
            </label>
            <label>
              Due date
              <DateField
                required
                value={bill.dueDate}
                min={bill.date || undefined}
                onChange={(e) => update({ dueDate: e.target.value })}
              />
            </label>
            <label>
              GST treatment
              <ControlSelect
                value={mode}
                disabled={p.busy}
                onChange={(e) => {
                  setMode(e.target.value as typeof mode);
                  fail("");
                }}
              >
                <option value="">Choose treatment</option>
                <option value="local">Intra-state · CGST + SGST</option>
                <option value="interstate">Inter-state · IGST</option>
                <option value="none">No GST</option>
              </ControlSelect>
            </label>
            <label>
              Printed total (₹)
              <Input
                required
                inputMode="decimal"
                maxLength={20}
                value={bill.total}
                onChange={(e) => update({ total: e.target.value })}
              />
            </label>
          </div>
          {printed && (
            <p
              role="status"
              className={conflict || gstin.kind !== "standard" ? "text-destructive" : "bl-hint"}
            >
              {gstin.kind !== "standard"
                ? gstin.message
                : conflict
                  ? "The printed GSTIN differs from this contact. Check the supplier and the bill."
                  : supplier
                    ? "GSTIN matches the selected supplier. Confirm the name and registration before saving."
                    : "Select the supplier with this GSTIN" +
                      (canAddContact ? " or add a contact." : ".")}
            </p>
          )}
          <div {...lines.container}>
            <h2>Bill items</h2>
            <p className="bl-hint">
              Use whole quantities and rates before tax. Only linked lines update stock when posted.
            </p>
            {bill.items.map((item, i) => {
              const linked = stock.get(item.stockId);
              const unit = item.unit?.trim().toLowerCase();
              return (
                <div key={item.key} className="capture-line">
                  {(["description", "hsn", "unit", "quantity", "rate", "tax"] as const).map(
                    (key, j) => (
                      <label key={key}>
                        {["Description", "HSN/SAC", "Unit", "Qty", "Rate (₹)", "GST %"][j]}
                        <Input
                          required={key !== "hsn" && key !== "unit"}
                          data-line-cell={key}
                          data-line-description={key === "description" || undefined}
                          aria-label={"Line " + (i + 1) + " " + key}
                          value={item[key] ?? ""}
                          maxLength={
                            key === "description"
                              ? 1000
                              : key === "hsn"
                                ? 64
                                : key === "unit"
                                  ? 50
                                  : 20
                          }
                          inputMode={
                            key === "description" || key === "unit"
                              ? "text"
                              : key === "quantity" || key === "hsn"
                                ? "numeric"
                                : "decimal"
                          }
                          onChange={(e) =>
                            update({
                              items: bill.items.map((line, n) =>
                                n === i ? { ...line, [key]: e.target.value } : line,
                              ),
                            })
                          }
                        />
                      </label>
                    ),
                  )}
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={"Remove line " + (i + 1)}
                    disabled={bill.items.length === 1}
                    onClick={() => update({ items: bill.items.filter((_, n) => n !== i) })}
                  >
                    <Trash2 />
                  </Button>
                  {(stock.size > 0 || item.stockId) && (
                    <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <button
                        type="button"
                        className="bl-link"
                        aria-label={`${item.stockId ? "Change" : "Link"} stock on line ${i + 1}`}
                        onClick={() => setPicking(i)}
                      >
                        {item.stockId ? "Change stock" : "Link stock"}
                      </button>
                      {item.stockId && (
                        <>
                          <span className="wrap-anywhere">
                            {linked
                              ? `${linked.sku} · ${linked.name} · ${linked.unit}`
                              : "Item unavailable"}
                          </span>
                          <button
                            type="button"
                            className="bl-link"
                            aria-label={`Unlink stock on line ${i + 1}`}
                            onClick={() => linkStock(i, "")}
                          >
                            Unlink
                          </button>
                          {linked && unit && unit !== linked.unit.toLowerCase() && (
                            <span
                              className="basis-full text-destructive wrap-anywhere"
                              role="status"
                            >
                              Check quantity and rate. Stock uses {linked.unit}. Raven won’t convert
                              units.
                            </span>
                          )}
                          {linked && !unit && (
                            <span className="bl-hint wrap-anywhere">
                              The draft will use {linked.unit}.
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              {...lines.button}
              disabled={bill.items.length >= 50}
            >
              <Plus /> Add line
            </Button>
          </div>
          <section
            aria-label="Printed GST amounts"
            className="grid gap-2 border-t border-border pt-4"
          >
            <h2>GST on the bill</h2>
            <p className="bl-hint">
              Enter the rupee totals shown on the bill. Leave a field blank if the amount is
              missing.
            </p>
            <div className="capture-tax">
              {components.map(({ field, label, expected, error, supplied }) => (
                <div key={field} className="grid min-w-0 gap-1">
                  <label>
                    Printed {label} (₹)
                    <Input
                      inputMode="decimal"
                      maxLength={20}
                      placeholder="Optional"
                      value={bill[field] ?? ""}
                      aria-invalid={!!error}
                      aria-describedby={`capture-${field}`}
                      onChange={(e) => update({ [field]: e.target.value })}
                    />
                  </label>
                  <span
                    id={`capture-${field}`}
                    className={`text-xs tabular-nums wrap-anywhere ${error ? "text-destructive" : supplied && expected !== undefined ? "text-gain" : "text-muted-foreground"}`}
                  >
                    Raven {expected === undefined ? "—" : money(expected)}
                  </span>
                </div>
              ))}
            </div>
            <div role="status">
              {gstError ? (
                <p className="text-destructive">{gstError}</p>
              ) : (
                gstSupplied &&
                (!mode ? (
                  <p className="bl-hint">Select GST treatment to compare the printed amounts.</p>
                ) : (
                  amounts && <p className="text-gain">Entered GST amounts match Raven.</p>
                ))
              )}
            </div>
          </section>
          <div className="bl-summary border-t border-border pt-4" aria-live="polite">
            <div>
              <span>Subtotal</span>
              <span>{amounts ? money(amounts.subtotal) : "—"}</span>
            </div>
            <div>
              <span>GST</span>
              <span>{amounts ? money(amounts.tax) : "—"}</span>
            </div>
            <div className="bl-total">
              <strong>Calculated total</strong>
              <strong>{amounts ? money(amounts.total) : "—"}</strong>
            </div>
            {amounts && amounts.difference !== undefined && amounts.total > 0 && (
              <p
                className={
                  amounts.difference !== 0 ? "text-destructive" : gstError ? "bl-hint" : "text-gain"
                }
              >
                {amounts.difference === 0
                  ? "Matches the printed total"
                  : money(Math.abs(amounts.difference)) +
                    (amounts.difference > 0 ? " above" : " below") +
                    " the printed total"}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="bl-row">
            <span className="bl-hint">No stock or ledger changes until posted.</span>
            <Button type="submit" disabled={p.busy || !!gstError}>
              {p.member && p.books.company.requireIssueApproval
                ? "Send for approval"
                : "Save draft"}
            </Button>
          </div>
        </fieldset>
      </form>
      {picking !== undefined && bill.items[picking] && (
        <StockPicker
          stock={p.books.stockItems}
          number={picking + 1}
          description={bill.items[picking].description}
          choose={(id) => linkStock(picking, id)}
          close={() => setPicking(undefined)}
        />
      )}
    </div>
  );
}
