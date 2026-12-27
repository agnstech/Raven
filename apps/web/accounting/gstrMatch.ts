import type { Invoice } from "./books.ts";
import { formatPaise } from "./financialStatements.ts";
import { gstinIssue, placeOfSupplyIssue } from "./gst.ts";
import { inspectGstin } from "./gstin.ts";

export const template2B =
  "GSTIN of supplier,Trade/Legal name,Invoice number,Invoice date,Invoice value,Taxable value,Integrated tax,Central tax,State/UT tax,Cess";
export const maxBytes2B = 8 * 1024 * 1024;
const referencePattern = /^(?=.*[a-zA-Z0-9])[a-zA-Z0-9/-]{1,16}$/;

export const fields2B = {
  date: "Invoice date",
  total: "Invoice value",
  taxable: "Taxable value",
  igst: "IGST",
  cgst: "CGST",
  sgst: "SGST / UTGST",
  cess: "Cess",
};
type Field = keyof typeof fields2B;
export const columns2B = Object.keys(fields2B) as Field[];
type Document = {
  supplier: string;
  gstin: string;
  reference: string;
  date: string;
  total: bigint;
  taxable: bigint;
  igst: bigint;
  cgst: bigint;
  sgst: bigint;
  cess: bigint | null;
};
export type StatementRow = Document & { line: number };
type PurchaseRow = Document & {
  id: string;
  bill: string;
  unallocated: bigint;
  recipient: string;
  place: string;
  taxMode: Invoice["taxMode"];
};
export const buckets2B = [
  "Mismatch",
  "Only in books",
  "Only in 2B",
  "Duplicate",
  "Check bill",
  "Matched",
] as const;
type Bucket = (typeof buckets2B)[number];
type Group = { key: string; fy: string; books: PurchaseRow[]; statement: StatementRow[] };
export type MatchGroup = Group & {
  status: Bucket;
  reason: string;
  differences: Field[];
  candidate?: PurchaseRow | StatementRow;
};

const openStates2B = ["To review", "Follow up"] as const;
export const reviewStates2B = [...openStates2B, "Reviewed"] as const;
export type ReviewState2B = (typeof reviewStates2B)[number];
export type Decisions2B = ReadonlyMap<string, { status: ReviewState2B; books: PurchaseRow[] }>;

export function reviewOptions2B(group: MatchGroup): readonly ReviewState2B[] {
  if (group.status === "Matched") return [];
  return group.status === "Duplicate" || group.status === "Check bill"
    ? openStates2B
    : reviewStates2B;
}

export const checks2B: Record<Bucket, string> = {
  Mismatch: "Compare the flagged fields with the supplier invoice.",
  "Only in books": "Check other statement months and confirm the reference with the supplier.",
  "Only in 2B": "Look for a missing bill or a different supplier reference in purchases.",
  Duplicate: "Check each source row for repeated invoices or split entries.",
  "Check bill": "Check both GSTINs, reference, place of supply and tax mode against the invoice.",
  Matched: "",
};

export function reviewStatus2B(group: MatchGroup, decisions: Decisions2B) {
  if (group.status === "Matched") return null;
  const saved = decisions.get(group.key);
  // Each statement owns its decisions, but the books can change while it stays open.
  if (
    !saved ||
    !reviewOptions2B(group).includes(saved.status) ||
    saved.books.length !== group.books.length
  )
    return "To review";
  const unchanged = group.books.every((book, i) => {
    const previous = saved.books[i]!;
    return (
      book === previous ||
      (Object.keys(book) as (keyof PurchaseRow)[]).every((key) => book[key] === previous[key])
    );
  });
  return unchanged ? saved.status : "To review";
}

export function totals2B(groups: readonly MatchGroup[]) {
  let books = 0n;
  let statement = 0n;
  let booksTax = 0n;
  let statementTax = 0n;
  for (const group of groups) {
    for (const bill of group.books) {
      books += bill.total;
      booksTax += bill.igst + bill.cgst + bill.sgst + bill.unallocated;
    }
    for (const row of group.statement) {
      statement += row.total;
      statementTax += row.igst + row.cgst + row.sgst + (row.cess ?? 0n);
    }
  }
  return {
    books,
    statement,
    booksTax,
    statementTax,
    difference: books - statement,
    taxDifference: booksTax - statementTax,
  };
}

export function filter2B(
  groups: readonly MatchGroup[],
  decisions: Decisions2B,
  filter: string,
  review: string,
  query: string,
) {
  const term = query.trim().toLowerCase();
  const counts = new Map<string, number>([["All", groups.length]]);
  const visible = groups.filter((group) => {
    const status = reviewStatus2B(group, decisions);
    counts.set(group.status, (counts.get(group.status) ?? 0) + 1);
    if (status) counts.set(status, (counts.get(status) ?? 0) + 1);
    if (filter !== "All" && group.status !== filter) return false;
    if (review !== "All" && status !== review) return false;
    return (
      !term ||
      [...group.books, ...group.statement].some((row) =>
        [row.supplier, row.gstin, row.reference, "bill" in row ? row.bill : ""].some((s) =>
          s.toLowerCase().includes(term),
        ),
      )
    );
  });
  return { counts, visible, totals: totals2B(visible) };
}

// Worksheet exports may have title rows, two header levels and quoted line breaks.
function worksheet(source: string) {
  if (source.length > maxBytes2B || source.includes("\0"))
    throw new Error("Use a UTF-8 CSV up to 8 MB.");
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const directive = /^sep=([,;\t])\n/i.exec(text);
  const separator = directive?.[1] ?? ",";
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let line = directive ? 2 : 1;
  let start = line;
  let value = "";
  let quoted = false;
  let closed = false;
  for (let i = directive?.[0].length ?? 0; i <= text.length; i++) {
    const c = text[i] ?? "\n";
    if (value.length > 4096) throw new Error("Check the long field on line " + start + ".");
    if (quoted) {
      if (c !== '"') {
        if (c === "\n") line++;
        value += c;
      } else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === separator || c === "\n") {
      cells.push(value.trim());
      value = "";
      closed = false;
      if (cells.length > 100) throw new Error("Keep at most 100 columns.");
      if (c === "\n") {
        if (cells.some(Boolean)) rows.push({ line: start, cells });
        if (rows.length > 20012) throw new Error("Use up to 20,000 invoices.");
        cells = [];
        start = ++line;
      }
    } else if (c === '"' && !value && !closed) quoted = true;
    else if (c === '"' || (closed && c.trim()))
      throw new Error("Check CSV quotes on line " + line + ".");
    else value += c;
  }
  if (quoted) throw new Error("Close the quote starting on line " + start + ".");
  return rows;
}

function heading(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(?:inr|rs)$/, "");
}

export function parse2B(source: string, recipient?: string): StatementRow[] {
  const rows = worksheet(source);
  const ids = ["gstinofsupplier", "suppliergstin", "gstin", "gstinuinofsupplier"];
  const numbers = ["invoicenumber", "invoiceno", "documentnumber", "documentno"];
  const invoiceHeaders = [...numbers, "invoicedetails", "taxablevalue", "taxableamount"];
  const first = rows
    .slice(0, 11)
    .findIndex(
      ({ cells }) =>
        cells.some((s) => ids.includes(heading(s))) &&
        cells.some((s) => invoiceHeaders.includes(heading(s))),
    );
  if (first < 0)
    throw new Error("Cannot find GSTIN of supplier. Use the B2B worksheet or the template.");
  const recipientLabels = ["gstinofrecipient", "recipientgstin", "gstinuinofrecipient"];
  const companyIssue =
    recipient === undefined ? "" : gstinIssue(inspectGstin(recipient), "Company");
  function checkRecipient(value: string, line: number) {
    const issue = gstinIssue(inspectGstin(value), "Recipient");
    if (issue) throw new Error("Line " + line + " · " + issue);
    if (companyIssue) throw new Error(companyIssue + " Check the company GSTIN in Settings.");
    if (recipient !== undefined && value.toUpperCase() !== recipient.trim().toUpperCase())
      throw new Error(
        "Line " +
          line +
          " · Recipient GSTIN differs from this company. Check the file and company.",
      );
  }
  // A worksheet may name the recipient above the supplier table or on each invoice.
  for (const { line, cells } of rows.slice(0, first)) {
    const parts = cells.filter(Boolean);
    const label = parts[0]?.split(/[:：]/, 2);
    if (label && ["gstin", ...recipientLabels].includes(heading(label[0]!)))
      checkRecipient(label[1]?.trim() || parts[1] || "", line);
  }
  const headers = rows[first]!.cells.map(heading);
  let offset = first + 1;
  if (
    !headers.some((h) => numbers.includes(h)) &&
    rows[offset]?.cells.some((s) => numbers.includes(heading(s)))
  ) {
    rows[offset++]!.cells.forEach((s, i) => {
      if (s.trim()) headers[i] = heading(s);
    });
  }
  function column(names: string[], label?: string) {
    const matches = headers.flatMap((h, i) => (names.includes(h) ? [i] : []));
    if (matches.length > 1) throw new Error("Duplicate column for " + (label ?? names[0]) + ".");
    if (!matches.length && label)
      throw new Error("Missing column for " + label + ". Check the template.");
    return matches[0] ?? -1;
  }
  const gstin = column(ids, "supplier GSTIN");
  const recipientIndex = column(recipientLabels);
  const supplier = column(["tradelegalname", "tradename", "suppliername", "legalname", "supplier"]);
  const reference = column(numbers, "invoice number");
  const date = column(["invoicedate", "documentdate"], "invoice date");
  const total = column(
    ["invoicevalue", "invoicetotal", "invoiceamount", "totalinvoicevalue"],
    "invoice value",
  );
  const taxable = column(["taxablevalue", "taxableamount"], "taxable value");
  const igst = column(["integratedtax", "igst", "igstamount"], "IGST");
  const cgst = column(["centraltax", "cgst", "cgstamount"], "CGST");
  const sgst = column(
    ["stateuttax", "statetax", "sgst", "sgstutgst", "utgst", "sgstamount"],
    "SGST / UTGST",
  );
  const cess = column(["cess", "cessamount"]);
  const type = column(["invoicetype", "documenttype"]);
  const reverse = column(
    ["supplyattractreversecharge", "supplyattractsreversecharge", "reversecharge", "rcm"].flatMap(
      (name) => [name, name + "yn", name + "yesno"],
    ),
  );
  const ordinals = rows[offset]?.cells;
  if (ordinals?.length === headers.length && ordinals.every((s, i) => s === String(i + 1)))
    offset++;
  if (rows.length <= offset || rows.length - offset > 20000)
    throw new Error("Include 1 to 20,000 invoices below the headers.");
  return rows.slice(offset).map(({ cells, line }) => {
    function fail(message: string): never {
      throw new Error("Line " + line + " · " + message);
    }
    function amount(index: number, label: string) {
      const raw = cells[index]!.replace(/^₹\s*/, "");
      if (
        raw.length > 25 ||
        !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(raw)
      )
        fail(
          "Check " + label + ". Use non-negative INR with up to two decimals and explicit zeros.",
        );
      const [whole, fraction = ""] = raw.replaceAll(",", "").split(".");
      const paise = BigInt(whole + fraction.padEnd(2, "0"));
      if (paise > BigInt(Number.MAX_SAFE_INTEGER)) fail(label + " is too large.");
      return paise;
    }
    if (cells.length !== headers.length)
      fail("Expected " + headers.length + " columns. Check quotes and separators.");
    if (recipientIndex >= 0) checkRecipient(cells[recipientIndex]!, line);
    const id = cells[gstin]!;
    const ref = cells[reference]!;
    const issue = gstinIssue(inspectGstin(id), "Supplier");
    if (issue) fail(issue);
    if (!referencePattern.test(ref))
      fail(
        "Use 1–16 characters with at least one letter or digit. Only / and - are allowed as separators.",
      );
    if (type >= 0 && !/^(?:regular(?: invoice)?|r|invoice|b2b)$/i.test(cells[type]!))
      fail("Include regular B2B invoices only.");
    if (reverse >= 0 && !/^(?:no|n|0)$/i.test(cells[reverse]!))
      fail("Exclude reverse-charge invoices and mark regular supplies as No.");
    const raw = cells[date]!;
    const parts = /^(\d{1,2})([-/])(\d{1,2})\2(\d{4})$/.exec(raw);
    const iso = parts
      ? parts[4] + "-" + parts[3]!.padStart(2, "0") + "-" + parts[1]!.padStart(2, "0")
      : raw;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(iso) ||
      !Number.isFinite(Date.parse(iso)) ||
      new Date(iso).toISOString().slice(0, 10) !== iso
    )
      fail("Use a valid invoice date in DD-MM-YYYY, DD/MM/YYYY or YYYY-MM-DD.");
    return {
      line,
      gstin: id.toUpperCase(),
      supplier: cells[supplier] ?? "",
      reference: ref,
      date: iso,
      total: amount(total, "invoice value"),
      taxable: amount(taxable, "taxable value"),
      igst: amount(igst, "IGST"),
      cgst: amount(cgst, "CGST"),
      sgst: amount(sgst, "SGST / UTGST"),
      cess: cess < 0 ? null : amount(cess, "cess"),
    };
  });
}

function assess(
  group: Group,
  month: string,
  recipient: string | undefined,
  companyIssue: string,
): MatchGroup {
  const { books, statement } = group;
  const result = (status: Bucket, reason: string, differences: Field[] = []): MatchGroup => ({
    ...group,
    status,
    reason,
    differences,
  });
  if (books.length > 1 || statement.length > 1)
    return result(
      "Duplicate",
      books.length +
        " in books · " +
        statement.length +
        " in 2B. Check repeated references or split rows.",
    );
  const book = books[0];
  const row = statement[0];
  if (!book)
    return result(
      "Only in 2B",
      "No issued purchase with this key. Check the supplier and reference.",
    );
  const supplier = inspectGstin(book.gstin);
  const idIssue =
    gstinIssue(supplier, "Supplier") ||
    gstinIssue(inspectGstin(book.recipient), "Saved recipient") ||
    companyIssue;
  if (idIssue) return result("Check bill", idIssue);
  if (!referencePattern.test(book.reference))
    return result("Check bill", "Check the supplier invoice reference before matching.");
  if (recipient && book.recipient.toUpperCase() !== recipient)
    return result("Check bill", "The recipient GSTIN saved on the bill differs from this company.");
  if (book.place) {
    const issue = placeOfSupplyIssue(book.place, supplier.stateCode, book.taxMode);
    if (issue) return result("Check bill", issue);
  }
  if (!row)
    return result(
      "Only in books",
      "Absent from this file. Check other statements and supplier details.",
    );
  const differences = columns2B.filter((field) =>
    field === "cess" ? !!row.cess : book[field] !== row[field],
  );
  const reasons = differences.map((field) =>
    field === "cess" ? "Cess not recorded separately" : fields2B[field],
  );
  if (book.unallocated) reasons.push("Unallocated book tax");
  if (row.date.slice(0, 7) > month) reasons.push("Invoice dated after the statement month");
  return reasons.length
    ? result("Mismatch", reasons.join(" · "), differences)
    : result("Matched", "Date and compared amounts agree.");
}

type Bill = Pick<
  Invoice,
  | "kind"
  | "status"
  | "date"
  | "reference"
  | "number"
  | "id"
  | "taxMode"
  | "placeOfSupply"
  | "tax"
  | "total"
  | "subtotal"
> & {
  party: Pick<Invoice["party"], "name" | "taxId">;
  company?: Pick<Invoice["company"], "taxId">;
};

// Compare one-sided exceptions only. Keep the original groups intact for totals and review.
function suggestReferences(groups: MatchGroup[]) {
  const index = new Map<string, MatchGroup[]>();
  function indexDocument(group: MatchGroup, doc: PurchaseRow | StatementRow) {
    if (doc.cess || ("unallocated" in doc && doc.unallocated)) return;
    const key = [
      doc.gstin.toUpperCase(),
      doc.date,
      doc.total,
      doc.taxable,
      doc.igst,
      doc.cgst,
      doc.sgst,
    ].join("|");
    const entries = index.get(key);
    if (entries) entries.push(group);
    else index.set(key, [group]);
  }
  // Duplicate rows count against uniqueness but cannot become either side of a hint.
  for (const group of groups) {
    if (
      group.status !== "Only in books" &&
      group.status !== "Only in 2B" &&
      group.status !== "Duplicate"
    )
      continue;
    for (const book of group.books) indexDocument(group, book);
    for (const row of group.statement) indexDocument(group, row);
  }
  for (const entries of index.values()) {
    if (entries.length !== 2) continue;
    const books = entries.find((g) => g.status === "Only in books");
    const statement = entries.find((g) => g.status === "Only in 2B");
    if (!books || !statement) continue;
    const bill = books.books[0]!;
    const row = statement.statement[0]!;
    books.candidate = row;
    statement.candidate = bill;
    const reason = "Same GSTIN, date and amounts. Check reference against ";
    books.reason = reason + "2B line " + row.line + " (" + row.reference + ").";
    statement.reason = reason + "bill " + bill.bill + " (" + bill.reference + ").";
  }
}

export function match2B(
  invoices: readonly Bill[],
  statement: readonly StatementRow[],
  month: string,
  recipient?: string,
) {
  const groups = new Map<string, Group>();
  const companyIssue =
    recipient === undefined ? "" : gstinIssue(inspectGstin(recipient), "Company");
  const companyId = recipient?.trim().toUpperCase();
  function groupFor(doc: Document, fallback: string) {
    const year = Number(doc.date.slice(0, 4)) - (doc.date.slice(5, 7) < "04" ? 1 : 0);
    const fy = year + "–" + String(year + 1).slice(-2);
    const key =
      inspectGstin(doc.gstin).kind === "standard" && referencePattern.test(doc.reference)
        ? [fy, doc.gstin.toUpperCase(), doc.reference.toUpperCase()].join("|")
        : fallback;
    let group = groups.get(key);
    if (!group) {
      group = { key, fy, books: [], statement: [] };
      groups.set(key, group);
    }
    return group;
  }
  for (const row of statement) groupFor(row, "line|" + row.line).statement.push(row);
  for (const invoice of invoices) {
    if (invoice.kind !== "purchase" || invoice.status !== "issued") continue;
    const tax = BigInt(invoice.tax);
    const cgst = invoice.taxMode === "local" ? tax / 2n : 0n;
    const sgst = invoice.taxMode === "local" ? tax - cgst : 0n;
    const igst = invoice.taxMode === "interstate" ? tax : 0n;
    const book = {
      id: invoice.id,
      bill: invoice.number,
      supplier: invoice.party.name,
      recipient: invoice.company?.taxId.trim() ?? "",
      place: invoice.placeOfSupply?.trim() ?? "",
      taxMode: invoice.taxMode,
      gstin: invoice.party.taxId.trim(),
      reference: invoice.reference.trim(),
      date: invoice.date,
      taxable: BigInt(invoice.subtotal),
      total: BigInt(invoice.total),
      igst,
      cgst,
      sgst,
      cess: null,
      unallocated: tax - igst - cgst - sgst,
    };
    groupFor(book, "bill|" + book.id).books.push(book);
  }
  // Late reporting can put older invoices in this statement. Keep all their candidates.
  const results = [...groups.values()]
    .filter((g) => g.statement.length || g.books.some((b) => b.date.slice(0, 7) === month))
    .map((group) => assess(group, month, companyId, companyIssue))
    .sort((a, b) => buckets2B.indexOf(a.status) - buckets2B.indexOf(b.status));
  suggestReferences(results);
  return results;
}

export function example2B(month: string) {
  const vendors = [
    { name: "Demo Paper Co", taxId: "27ABCCE1234F1Z2" },
    { name: "Example Tools", taxId: "29ABCCE5678G1Z8" },
  ];
  const invoices: Bill[] = ["A/01", "A/02", "B/03", "B/04", ""].map((reference, i) => ({
    kind: "purchase",
    status: "issued",
    date: month + "-0" + (i + 1),
    reference,
    id: String(i),
    number: "DEMO-" + (i + 1),
    party: vendors[i < 2 ? 0 : 1]!,
    company: { taxId: "27ABCCE9876F1Z6" },
    placeOfSupply: "27 Maharashtra",
    taxMode: i < 2 ? "local" : "interstate",
    tax: 18000,
    subtotal: 100000,
    total: 118000,
  }));
  const statement = parse2B(
    [
      template2B,
      "27ABCCE1234F1Z2,Demo Paper Co,A/01," + month + "-01,1180,1000,0,90,90,0",
      "27ABCCE1234F1Z2,Demo Paper Co,A/02," + month + "-03,1180,1000,180,0,0,0",
      "29ABCCE5678G1Z8,Example Tools,B/04," + month + "-04,1180,1000,180,0,0,0",
      "29ABCCE5678G1Z8,Example Tools,B/04," + month + "-04,1180,1000,180,0,0,0",
      "29ABCCE5678G1Z8,Example Tools,B-03," + month + "-03,1180,1000,180,0,0,0",
    ].join("\n"),
  );
  return match2B(invoices, statement, month);
}

function csvLine(values: (string | bigint | null)[]) {
  return values
    .map((value) => {
      if (typeof value === "bigint") return formatPaise(value, "csv");
      const raw = value ?? "";
      const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(raw) ? "'" + raw : raw;
      return '"' + safe.replaceAll('"', '""') + '"';
    })
    .join(",");
}

export function export2B(
  groups: MatchGroup[],
  month: string,
  company: string,
  decisions: Decisions2B = new Map(),
) {
  const lines = [
    csvLine([
      "Company",
      "Statement month",
      "Group",
      "Status",
      "Reason",
      "FY",
      "Source",
      "Bill / CSV line",
      "Supplier GSTIN",
      "Supplier",
      "Invoice number",
      ...columns2B.map((k) => fields2B[k]),
      "Unallocated book tax",
      "Review status",
      "Suggested check",
      "Group invoice value (books less 2B, once per group)",
      "Group tax (books less 2B, once per group)",
    ]),
  ];
  groups.forEach((group, i) => {
    const status = reviewStatus2B(group, decisions);
    const totals = totals2B([group]);
    for (const [index, doc] of [...group.books, ...group.statement].entries()) {
      lines.push(
        csvLine([
          company,
          month,
          String(i + 1),
          group.status,
          group.reason,
          group.fy,
          "bill" in doc ? "Books" : "GSTR-2B",
          "bill" in doc ? doc.bill : String(doc.line),
          doc.gstin,
          doc.supplier,
          doc.reference,
          ...columns2B.map((k) => doc[k]),
          "unallocated" in doc ? doc.unallocated : null,
          status,
          checks2B[group.status],
          index === 0 ? totals.difference : null,
          index === 0 ? totals.taxDifference : null,
        ]),
      );
    }
  });
  return "\uFEFF" + lines.join("\r\n");
}

export function openSuppliers2B(groups: readonly MatchGroup[], decisions: Decisions2B) {
  const suppliers = new Map<string, { name: string; issues: MatchGroup[] }>();
  for (const group of groups) {
    const status = reviewStatus2B(group, decisions);
    if (!status || status === "Reviewed") continue;
    const docs = [...group.books, ...group.statement];
    const first = docs[0];
    if (!first || inspectGstin(first.gstin).kind !== "standard") continue;
    const gstin = first.gstin.trim().toUpperCase();
    if (docs.some((doc) => doc.gstin.trim().toUpperCase() !== gstin)) continue;
    const supplier = suppliers.get(gstin) ?? { name: first.supplier, issues: [] };
    supplier.issues.push(group);
    suppliers.set(gstin, supplier);
  }
  return suppliers;
}

export function supplierCsv2B(
  groups: readonly MatchGroup[],
  decisions: Decisions2B,
  gstin: string,
  month: string,
  company: string,
) {
  const issues = openSuppliers2B(groups, decisions).get(gstin)?.issues;
  if (!issues?.length) return null;
  const lines = [
    csvLine([
      "Buyer",
      "Statement month",
      "Supplier GSTIN",
      "Group",
      "Result",
      "Fields to confirm",
      "Source",
      "Invoice number",
      ...columns2B.map((k) => fields2B[k]),
    ]),
  ];
  issues.forEach((group, i) => {
    for (const doc of [...group.books, ...group.statement]) {
      lines.push(
        csvLine([
          company,
          month,
          gstin,
          String(i + 1),
          group.status,
          group.differences.map((k) => fields2B[k]).join(", "),
          "bill" in doc ? "Buyer records" : "GSTR-2B",
          doc.reference,
          ...columns2B.map((k) => doc[k]),
        ]),
      );
    }
  });
  return "\uFEFF" + lines.join("\r\n");
}
export const imsOptions = ["Unreviewed", "Accept", "Reject", "Pending"] as const;
export type ImsChoice = (typeof imsOptions)[number];
export type ImsPlans = ReadonlyMap<string, { choice: ImsChoice; snapshot: string }>;
export function imsSnapshot(group: MatchGroup) {
  return JSON.stringify([group.status, group.books, group.statement], (_, v) =>
    typeof v === "bigint" ? String(v) : v,
  );
}
export function imsChoice(group: MatchGroup, plans: ImsPlans) {
  if (group.statement.length !== 1 || group.status === "Duplicate" || group.status === "Check bill")
    return null;
  const saved = plans.get(group.key);
  return saved && saved.snapshot === imsSnapshot(group) ? saved.choice : "Unreviewed";
}
export function imsCsv(
  groups: MatchGroup[],
  plans: ImsPlans,
  month: string,
  company: string,
  recipient: string,
) {
  const rows = [
    csvLine([
      "Month",
      "Company",
      "Recipient",
      "Supplier GSTIN",
      "Invoice",
      "Date",
      "Source line",
      "Match",
      "Local IMS proposal only - no portal action or ITC determination",
      "IGST",
      "CGST",
      "SGST",
      "Cess",
    ]),
  ];
  for (const group of groups)
    for (const row of group.statement)
      rows.push(
        csvLine([
          month,
          company,
          recipient,
          row.gstin,
          row.reference,
          row.date,
          String(row.line),
          group.status,
          imsChoice(group, plans) ?? "Blocked - check source",
          row.igst,
          row.cgst,
          row.sgst,
          row.cess,
        ]),
      );
  return "\ufeff" + rows.join("\r\n");
}
