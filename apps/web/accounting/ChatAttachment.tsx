import { FileText, ImageIcon, X } from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Modal } from "./Common";

function ImagePlaceholder() {
  return (
    <span className="flex size-full items-center justify-center p-3 text-muted-foreground">
      <ImageIcon className="size-4" />
    </span>
  );
}
type ThumbnailProps = ComponentProps<
  typeof import("~/components/chat/ComposerImageThumbnail").ComposerImageThumbnail
>;
const Thumbnail = lazy<ComponentType<ThumbnailProps>>(() =>
  import("~/components/chat/ComposerImageThumbnail")
    .then(({ ComposerImageThumbnail }) => ({ default: ComposerImageThumbnail }))
    .catch(() => ({ default: ImagePlaceholder })),
);

function sheet(rows: string[][]) {
  return (
    <div className="max-h-[60dvh] overflow-auto">
      <table className="w-full border-collapse text-left text-xs tabular-nums">
        <tbody>
          {rows.map((row, i) => (
            // oxlint-disable-next-line react/no-array-index-key -- Immutable worksheet coordinates, including duplicate lines.
            <tr key={i} className="odd:bg-muted/40">
              {row.map((cell, j) => (
                <td
                  // oxlint-disable-next-line react/no-array-index-key -- This column position identifies the cell.
                  key={j}
                  className="min-w-20 max-w-80 border border-border p-2 whitespace-pre-wrap wrap-anywhere"
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function documentPreview(file: File, signal: AbortSignal) {
  if (/\.pdf$/i.test(file.name)) {
    if (file.size > 12_000_000) return "PDF previews are limited to 12 MB.";
    const { pdfThumbnails } = await import("./billPdf");
    signal.throwIfAborted();
    const pages = await pdfThumbnails(file, signal);
    return <PdfPreview file={file} count={pages.length} />;
  }
  if (!/\.(xlsx|csv|txt)$/i.test(file.name)) return "Preview unavailable for this file type.";
  if (file.size > 2_000_000) return "Spreadsheet and text previews are limited to 2 MB.";
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (/\.xlsx$/i.test(file.name)) {
    const { readBillWorkbook } = await import("./billWorkbook");
    const sheets = await readBillWorkbook(bytes);
    return sheets.map(({ name, rows }) => (
      <section key={name} className="mb-4">
        <h3 className="mb-2 font-medium">{name}</h3>
        {sheet(rows)}
      </section>
    ));
  }
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (source.includes("\0")) return "Expected UTF-8 text.";
  if (/\.csv$/i.test(file.name)) {
    const { parseCsvTable } = await import("./contactImport");
    const { headers, rows } = parseCsvTable(source, 199, 40);
    return sheet([headers, ...rows.map((row) => row.cells)]);
  }
  return <pre className="text-sm whitespace-pre-wrap wrap-anywhere">{source || "Empty file"}</pre>;
}

function PdfPreview({ file, count }: { file: File; count: number }) {
  const [page, setPage] = useState(1);
  return (
    <>
      <div className="mb-2 flex items-center justify-center gap-4 text-sm">
        <button
          type="button"
          disabled={page === 1}
          className="disabled:opacity-40"
          onClick={() => setPage(page - 1)}
        >
          Previous
        </button>
        {page} / {count}
        <button
          type="button"
          disabled={page >= count}
          className="disabled:opacity-40"
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>
      <Preview key={page} file={file} page={page} />
    </>
  );
}

function Preview({ file, page, image }: { file: File; page?: number; image?: boolean }) {
  const [content, setContent] = useState<ReactNode>("Loading preview…");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    async function load() {
      if (!image && !page) return documentPreview(file, signal);
      let blob = file;
      if (page) {
        const { preparePdfPages } = await import("./billPdf");
        signal.throwIfAborted();
        const [rendered] = await preparePdfPages(file, [page], signal);
        if (!rendered) throw new Error();
        blob = rendered.file;
      }
      signal.throwIfAborted();
      url = URL.createObjectURL(blob);
      return (
        <img
          className="mx-auto max-h-[72dvh] max-w-full object-contain"
          src={url}
          alt={page ? "Page " + page : file.name}
          onError={() => setContent("Unable to display this image.")}
        />
      );
    }
    void load().then(
      (result) => {
        if (!signal.aborted) setContent(result);
      },
      (error) => {
        if (!signal.aborted)
          setContent(
            error instanceof Error
              ? error.message || "Preview unavailable."
              : "Preview unavailable.",
          );
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, image, page]);
  return (
    <div className="text-sm wrap-anywhere" aria-live="polite">
      {content}
    </div>
  );
}

export function ChatAttachment({
  file,
  remove,
  disabled,
  compact,
}: {
  file: File;
  remove?: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState<File>();
  const image = /^image\/(png|jpeg)$/.test(file.type) && file.size <= 12_000_000;
  const size =
    file.size >= 1_000_000
      ? (file.size / 1_000_000).toFixed(1) + " MB"
      : Math.ceil(file.size / 1000) + " KB";
  return (
    <div className="relative inline-flex max-w-full shrink-0 snap-start overflow-hidden rounded-lg border border-border/80 bg-background text-foreground">
      <button
        type="button"
        aria-label={"Preview " + file.name}
        aria-haspopup="dialog"
        className={
          image
            ? compact
              ? "size-16 cursor-zoom-in"
              : "max-w-full cursor-zoom-in"
            : "flex min-w-0 cursor-pointer items-center gap-2 p-3 text-left hover:bg-muted"
        }
        onClick={() => setOpen(file)}
      >
        {image ? (
          <Suspense fallback={<ImagePlaceholder />}>
            <Thumbnail
              file={file}
              alt={file.name}
              className={
                compact ? "h-full w-full object-cover" : "max-h-64 max-w-full object-contain"
              }
              fallback={<ImagePlaceholder />}
            />
          </Suspense>
        ) : (
          <>
            <FileText className="size-5 shrink-0 text-muted-foreground" />
            <span className={remove ? "min-w-0 pr-5" : "min-w-0"}>
              <span
                className={
                  compact ? "block max-w-40 truncate text-sm" : "block max-w-72 truncate text-sm"
                }
              >
                {file.name}
              </span>
              <span className="block text-xs text-muted-foreground">{size}</span>
            </span>
          </>
        )}
      </button>
      {remove && (
        <button
          type="button"
          disabled={disabled}
          aria-label={"Remove " + file.name}
          className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-background/90 shadow-sm hover:bg-muted disabled:opacity-50"
          onClick={remove}
        >
          <X className="size-3.5" />
        </button>
      )}
      {open === file &&
        createPortal(
          <Modal title={file.name} close={() => setOpen(undefined)} split>
            <Preview file={file} image={image} />
          </Modal>,
          document.body,
        )}
    </div>
  );
}
