import { getDocument, GlobalWorkerOptions, type PDFPageProxy } from "pdfjs-dist";
import { prepareReference, type Reference } from "./InvoiceStyleGuide";

const thumbnailEdge = 320;
const assets = new URL("./assets/", window.location.href).href;
GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";

async function renderPage(page: PDFPageProxy, edge: number, signal: AbortSignal) {
  const size = page.getViewport({ scale: 1 });
  const longest = Math.max(size.width, size.height);
  if (!Number.isFinite(longest) || !(Math.min(size.width, size.height) > 0))
    throw new Error("Invalid page dimensions.");
  const viewport = page.getViewport({ scale: edge / longest });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const render = page.render({ canvas, viewport, background: "#fff" });
  const cancel = () => render.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await render.promise;
    signal.throwIfAborted();
    // PDF.js can omit a failed scan without rejecting the render promise.
    if (edge === thumbnailEdge) {
      const pixels = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
      if (!pixels || pixels.every((channel) => channel === 255))
        throw new Error("Blank PDF thumbnail.");
    }
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not render page."))),
        "image/jpeg",
        0.94,
      );
    });
  } finally {
    signal.removeEventListener("abort", cancel);
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}

async function renderPdf<T>(
  file: File,
  selection: number[] | undefined,
  signal: AbortSignal,
  consume: (blob: Blob, pageNumber: number) => Promise<T>,
  unavailable?: () => T,
) {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const task = getDocument({
    data,
    useWasm: false,
    useWorkerFetch: true,
    cMapUrl: assets,
    standardFontDataUrl: assets,
    wasmUrl: assets,
    stopAtErrors: true,
    maxImageSize: 32_000_000,
    canvasMaxAreaInBytes: 32 * 1024 * 1024,
  });
  const cancel = () => {
    void task.destroy().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  let message = "Raven couldn’t read this PDF. Try a clear PNG or JPEG instead.";
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 20) {
      message = "Choose a PDF with up to 20 pages. Split longer documents first.";
      throw new Error(message);
    }
    const pages = selection ?? Array.from({ length: pdf.numPages }, (_, index) => index + 1);
    const output: T[] = [];
    for (const number of pages) {
      signal.throwIfAborted();
      try {
        const page = await pdf.getPage(number);
        signal.throwIfAborted();
        const blob = await renderPage(page, selection ? 2400 : thumbnailEdge, signal);
        signal.throwIfAborted();
        output.push(await consume(blob, number));
      } catch (error) {
        signal.throwIfAborted();
        if (!unavailable) {
          message = "Couldn’t prepare page " + number + ". Try a lower-resolution scan.";
          throw error;
        }
        output.push(unavailable());
      }
    }
    return output;
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException")
      throw new Error("Choose an unlocked copy of this PDF.", { cause: error });
    throw new Error(message, { cause: error });
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!task.destroyed) await task.destroy();
  }
}

export function pdfThumbnails(file: File, signal: AbortSignal) {
  return renderPdf<Blob | null>(
    file,
    undefined,
    signal,
    (blob) => Promise.resolve(blob),
    () => null,
  );
}

export function preparePdfPages(
  file: File,
  pages: number[],
  signal: AbortSignal,
): Promise<(Reference & { file: File })[]> {
  if (!pages.length || pages.length > 5) throw new Error("Choose one to five pages.");
  return renderPdf(file, pages, signal, async (blob, pageNumber) => {
    const page = new File([blob], "page.jpg", { type: "image/jpeg" });
    return { ...(await prepareReference(page)), pageNumber, file: page };
  });
}
