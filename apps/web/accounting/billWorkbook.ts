import { XMLParser, XMLValidator } from "fast-xml-parser";
import JSZip from "jszip";

const MiB = 1024 * 1024;
const repeated = new Set(["sheet", "Relationship", "row", "c", "si", "r", "xf", "numFmt"]);
const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: false,
  maxNestedTags: 48,
  isArray: (tag, _path, _leaf, attribute) => !attribute && repeated.has(tag),
});

type TextNode = string | { "#text"?: string };
type RichText = { t?: TextNode; r?: { t?: TextNode }[] };
type Cell = {
  "@_r"?: string;
  "@_s"?: string;
  "@_t"?: string;
  f?: unknown;
  v?: string;
  is?: RichText;
};
type Part = {
  workbook?: {
    workbookPr?: { "@_date1904"?: string };
    sheets?: { sheet?: { "@_name": string; "@_id": string; "@_state"?: string }[] };
  };
  Relationships?: {
    Relationship?: { "@_Id": string; "@_Target": string; "@_TargetMode"?: string }[];
  };
  sst?: { si?: RichText[] };
  styleSheet?: {
    numFmts?: { numFmt?: { "@_numFmtId": string; "@_formatCode": string }[] };
    cellXfs?: { xf?: { "@_numFmtId"?: string }[] };
  };
  worksheet?: { sheetData?: { row?: { "@_r"?: string; "@_hidden"?: string; c?: Cell[] }[] } };
};

function invalid(reason: string): never {
  throw new Error("Excel import failed. " + reason);
}

// JSZip exposes internalStream at runtime but omits it from JSZipObject's declarations.
function partReader(zip: JSZip) {
  let remaining = 6 * MiB;
  return async (path: string): Promise<Part> => {
    const entry = zip.file(path) as
      | (JSZip.JSZipObject & {
          internalStream(type: "uint8array"): JSZip.JSZipStreamHelper<Uint8Array>;
        })
      | null;
    if (!entry) return invalid("Missing workbook part " + path);
    const xml = await new Promise<string>((resolve, reject) => {
      const stream = entry.internalStream("uint8array");
      const decoder = new TextDecoder();
      let size = 0;
      let value = "";
      stream
        .on("data", (chunk) => {
          size += chunk.length;
          remaining -= chunk.length;
          if (size > 2 * MiB || remaining < 0) {
            stream.pause();
            reject(new Error("Excel workbook is too large after decompression."));
            return;
          }
          value += decoder.decode(chunk, { stream: true });
        })
        .on("error", reject)
        .on("end", () => resolve(value + decoder.decode()))
        .resume();
    });
    if (
      /<!DOCTYPE|<!ENTITY/i.test(xml) ||
      xml.includes("\uFFFD") ||
      XMLValidator.validate(xml) !== true
    ) {
      return invalid("Invalid or unsupported XML in " + path);
    }
    return parser.parse(xml) as Part;
  };
}

function rich(value?: RichText): string {
  const text = (node?: TextNode) => (typeof node === "string" ? node : (node?.["#text"] ?? ""));
  return value?.t !== undefined
    ? text(value.t)
    : (value?.r?.map((run) => text(run.t)).join("") ?? "");
}

function numericText(raw: string, id: number, code: string, date1904: boolean) {
  if (!raw) return "";
  const serial = Number(raw);
  if (!Number.isFinite(serial)) return invalid("Invalid numeric cell.");
  if (/^0{2,40}$/.test(code) && /^\d+$/.test(raw)) return raw.padStart(code.length, "0");
  const format = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
  if (id === 9 || id === 10 || format.includes("%"))
    return String(Number((serial * 100).toPrecision(15)));
  if ((id >= 14 && id <= 17) || id === 22 || /[yd]/i.test(format)) {
    const days = Math.floor(serial);
    if (days < 0 || days > 2958465 || (!date1904 && days === 60))
      return invalid("Invalid Excel date.");
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
    return new Date(epoch + days * 86400000).toISOString().slice(0, 10);
  }
  return raw;
}

/** Reads local XLSX parts only. Formula cells are rejected even when a cached value exists. */
export async function readBillWorkbook(
  bytes: Uint8Array,
): Promise<{ name: string; rows: string[][]; otherSheets?: boolean }[]> {
  if (bytes.length > 2 * MiB) return invalid("Select a workbook of at most 2 MB.");
  const zip = await JSZip.loadAsync(bytes).catch(() =>
    invalid("Select a valid, unencrypted .xlsx file."),
  );
  if (Object.keys(zip.files).length > 256) return invalid("Too many workbook parts.");
  const read = partReader(zip);
  const book = (await read("xl/workbook.xml")).workbook;
  const sheets = book?.sheets?.sheet;
  if (!sheets?.length || sheets.length > 10) return invalid("Expected 1 to 10 sheets.");
  const date1904 = ["1", "true"].includes(book?.workbookPr?.["@_date1904"] ?? "");
  const links = (await read("xl/_rels/workbook.xml.rels")).Relationships?.Relationship ?? [];
  const strings = zip.file("xl/sharedStrings.xml")
    ? (await read("xl/sharedStrings.xml")).sst?.si?.map(rich)
    : [];
  const styles = zip.file("xl/styles.xml") ? (await read("xl/styles.xml")).styleSheet : undefined;
  const codes = new Map(
    styles?.numFmts?.numFmt?.map((item) => [Number(item["@_numFmtId"]), item["@_formatCode"]]),
  );
  const result = [];
  let characters = 0;
  for (const sheet of sheets) {
    if (sheet["@_state"] && sheet["@_state"] !== "visible") continue;
    const name = sheet["@_name"];
    const link = links.find((item) => item["@_Id"] === sheet["@_id"]);
    const path = link?.["@_Target"]?.replace(/^\/xl\/|^\.\//, "");
    if (
      !name ||
      !sheet["@_id"] ||
      link?.["@_TargetMode"] === "External" ||
      !path ||
      !/^worksheets\/[^/\\]+\.xml$/.test(path)
    ) {
      return invalid("Invalid worksheet reference.");
    }
    const data = (await read("xl/" + path)).worksheet?.sheetData;
    if (data == null) return invalid("Missing worksheet data.");
    const rows: string[][] = [];
    for (const row of data.row ?? []) {
      if (["true", "1"].includes(row["@_hidden"] ?? "") && row.c?.length)
        return invalid("Unhide all rows in " + name + " before importing.");
      const index = Number(row["@_r"] ?? rows.length + 1);
      if (!Number.isInteger(index) || index <= rows.length || index > 200)
        return invalid("Expected ordered rows within 1–200.");
      while (rows.length < index) rows.push([]);
      const values = rows[index - 1]!;
      for (const cell of row.c ?? []) {
        if (cell.f !== undefined)
          return invalid("Formula cells are unsupported. Paste values before importing.");
        const ref = cell["@_r"];
        const match = ref?.match(/^([A-Z]{1,2})(\d{1,3})$/i);
        if (ref !== undefined && (!match || Number(match[2]) !== index))
          return invalid("Invalid cell address.");
        let column = values.length + 1;
        if (match) {
          column = 0;
          for (const letter of match[1]!.toUpperCase())
            column = column * 26 + letter.charCodeAt(0) - 64;
        }
        if (column <= values.length || column > 40)
          return invalid("Expected ordered columns within A–AN (40 columns).");
        while (values.length < column - 1) values.push("");
        const raw = cell.v ?? "";
        let value: string;
        switch (cell["@_t"]) {
          case "inlineStr":
            value = rich(cell.is);
            break;
          case "s": {
            const text = strings?.[Number(raw)];
            if (!/^\d+$/.test(raw) || text === undefined)
              return invalid("Invalid shared string reference.");
            value = text;
            break;
          }
          case "str":
          case "d":
            value = raw;
            break;
          case "b":
            value = raw === "1" ? "TRUE" : "FALSE";
            break;
          case undefined:
          case "n": {
            const id = Number(styles?.cellXfs?.xf?.[Number(cell["@_s"] ?? 0)]?.["@_numFmtId"] ?? 0);
            value = numericText(raw, id, codes.get(id) ?? "", date1904);
            break;
          }
          default:
            return invalid("Unsupported or erroneous cell in " + name);
        }
        if (typeof value !== "string" || value.length > 32767 || (characters += value.length) > MiB)
          return invalid("Invalid or oversized cell text.");
        values.push(value);
      }
    }
    result.push({ name, rows, ...(sheets.length > 1 ? { otherSheets: true } : {}) });
  }
  if (!result.length) return invalid("Choose a workbook with a visible worksheet.");
  return result;
}
