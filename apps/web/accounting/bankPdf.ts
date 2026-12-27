import { parseStatement, statementPaise } from "./reconciliation";

type Cell = { x: number; y: number; width: number; text: string };
const unsupported = "Cannot verify every PDF row. Use an aligned text table or export UTF-8 CSV.";

function table(cells: Cell[]) {
  const lines: Cell[][] = [];
  for (const cell of cells.sort((a, b) => b.y - a.y)) {
    const line = lines.at(-1);
    if (line && line[0]!.y - cell.y <= 1) line.push(cell);
    else lines.push([cell]);
  }
  if (lines.length < 2) throw new Error(unsupported);
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    if (line.some((c, i) => i && line[i - 1]!.x + line[i - 1]!.width >= c.x))
      throw new Error(unsupported);
  }
  // Admit only recognisable page furniture outside the table. A stray date,
  // amount or wrapped narration must never be silently dropped.
  const title = lines[0]!;
  if (
    title.length === 1 &&
    /^(?:bank statement|account statement|statement of account)$/i.test(title[0]!.text)
  )
    lines.shift();
  const footer = lines.at(-1)!;
  if (footer.length === 1 && /^page \d+ (?:of|\/) \d+$/i.test(footer[0]!.text)) lines.pop();
  if (lines.length < 2) throw new Error(unsupported);
  const header = lines[0]!;
  const columns = header.map((c) => {
    const name = c.text.toLowerCase().replace(/\s+/g, " ").trim();
    if (/^(?:closing |running )?balance$/.test(name)) return "balance";
    if (/^withdrawal (?:amt\.?|amount)$/.test(name)) return "withdrawal";
    if (/^deposit (?:amt\.?|amount)$/.test(name)) return "deposit";
    return name;
  });
  if (
    columns.length > 7 ||
    new Set(columns).size !== columns.length ||
    !columns.every((name) =>
      /^(date|transaction date|txn date|description|narration|particulars|reference|ref|reference no|debit|withdrawal|credit|deposit|amount|balance|value date)$/.test(
        name,
      ),
    )
  )
    throw new Error(unsupported);
  const rows = lines.slice(1).map((line) => {
    const fields = columns.map(() => "");
    for (const cell of line) {
      // Require an exact left or right alignment. Never guess the nearest money column.
      const matches = header.flatMap((h, i) =>
        Math.abs(h.x - cell.x) <= 1 || Math.abs(h.x + h.width - cell.x - cell.width) <= 1
          ? [i]
          : [],
      );
      const index = matches[0];
      if (matches.length !== 1 || index === undefined || fields[index])
        throw new Error(unsupported);
      // A long value may align at one edge while crossing another heading.
      if (header.some((h, i) => i !== index && cell.x < h.x + h.width && cell.x + cell.width > h.x))
        throw new Error(unsupported);
      fields[index] = cell.text;
    }
    return fields;
  });
  return { columns, rows };
}

export function parseBankPages(pages: Cell[][]) {
  const records: string[][] = [];
  for (const cells of pages) {
    const { columns, rows } = table(cells);
    if (!records.length) records.push(columns);
    else if (JSON.stringify(columns) !== JSON.stringify(records[0])) throw new Error(unsupported);
    records.push(...rows);
  }
  // Validate the complete document together, including duplicates across page breaks.
  const transactions = parseStatement(
    records
      .map((row) => row.map((value) => '"' + value.replaceAll('"', '""') + '"').join(","))
      .join("\n"),
  );
  const balance = records[0]!.indexOf("balance");
  const valueDate = records[0]!.indexOf("value date");
  let previous = 0n;
  let ascending = true,
    descending = true;
  for (const [index, transaction] of transactions.entries()) {
    const row = records[index + 1]!;
    if (valueDate >= 0 && !/^(?:\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})$/.test(row[valueDate]!))
      throw new Error(unsupported);
    if (balance < 0) continue;
    if (!row[balance]) throw new Error(unsupported);
    const current = BigInt(statementPaise(row[balance]!, true));
    if (index > 0) {
      ascending &&=
        transaction.date >= transactions[index - 1]!.date &&
        current - previous === BigInt(transaction.amount);
      descending &&=
        transaction.date <= transactions[index - 1]!.date &&
        previous - current === BigInt(transactions[index - 1]!.amount);
      if (!ascending && !descending)
        throw new Error(
          "Running balances do not match the PDF transactions. Check the statement or use CSV.",
        );
    }
    previous = current;
  }
  return transactions;
}

export async function readBankPdf(
  data: ArrayBuffer,
  ask: (retry: boolean) => Promise<string | null>,
  signal: AbortSignal,
) {
  const { getDocument, GlobalWorkerOptions, PasswordResponses, OPS } = await import("pdfjs-dist");
  signal.throwIfAborted();
  const assets = new URL("./assets/", window.location.href).href;
  GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
  const task = getDocument({
    data,
    stopAtErrors: true,
    canvasMaxAreaInBytes: 32 * 1024 * 1024,
    useWasm: false,
    useWorkerFetch: true,
    cMapUrl: assets,
    standardFontDataUrl: assets,
    wasmUrl: assets,
  });
  const cancel = () => {
    void task.destroy().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  const prompt = passwordPrompt(ask, signal, PasswordResponses.INCORRECT_PASSWORD);
  task.onPassword = prompt.respond;
  const pages: Cell[][] = [];
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 100) throw new Error(unsupported);
    let remaining = 2_000_000;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      if (page.rotate) throw new Error(unsupported);
      // A raster strip can contain whole transactions absent from the text layer.
      const operators = await page.getOperatorList();
      if (
        operators.fnArray.some((op) =>
          [
            OPS.paintImageXObject,
            OPS.paintInlineImageXObject,
            OPS.paintImageXObjectRepeat,
            OPS.paintInlineImageXObjectGroup,
            OPS.paintImageMaskXObject,
            OPS.paintImageMaskXObjectGroup,
            OPS.paintImageMaskXObjectRepeat,
          ].some((image) => image === op),
        )
      )
        throw new Error(unsupported);
      const cells: Cell[] = [];
      const { items } = await page.getTextContent({ disableNormalization: true });
      for (const item of items) {
        if (!("str" in item)) continue;
        remaining -= item.str.length + 16;
        if (remaining < 0) throw new Error(unsupported);
        const text = item.str.trim();
        if (!text) continue;
        const [a, b, c, d, x, y] = item.transform;
        if (
          item.dir !== "ltr" ||
          b ||
          c ||
          !(a > 0 && d > 0 && item.width > 0) ||
          ![x, y, item.width].every(Number.isFinite) ||
          /[\p{Cc}\p{Cf}\uFFFD]/u.test(text)
        )
          throw new Error(unsupported);
        cells.push({ x, y, width: item.width, text });
      }
      pages.push(cells);
      page.cleanup();
    }
  } catch {
    if (prompt.cancelled() || signal.aborted) return;
    throw new Error(unsupported);
  } finally {
    signal.removeEventListener("abort", cancel);
    await task.destroy().catch(() => {});
  }
  return parseBankPages(pages);
}

export function passwordPrompt(
  ask: (retry: boolean) => Promise<string | null>,
  signal: AbortSignal,
  incorrect: number,
) {
  let cancelled = false;
  const respond = async (update: (value: string | Error) => void, reason: number) => {
    if (signal.aborted) return;
    let value: string | null;
    try {
      value = await ask(reason === incorrect);
    } catch {
      if (!signal.aborted) update(new Error("Cannot open password dialog."));
      return;
    }
    if (signal.aborted) return;
    cancelled = value === null;
    update(value ?? new Error("Cancelled"));
  };

  return { respond, cancelled: () => cancelled };
}
