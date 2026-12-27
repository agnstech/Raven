import type { Party } from "./books.ts";
import { inspectGstin } from "./gstin.ts";

type Contact = Omit<Party, "id" | "salesTerms">;
export type Mapping = Record<keyof Contact, number>;
export const fields = ["name", "role", "phone", "email", "taxId", "address"] as const;
export const labels = {
  name: "Name",
  role: "Role",
  phone: "Phone",
  email: "Email",
  taxId: "GSTIN",
  address: "Address",
};
export const template = fields.map((key) => labels[key]).join(",");
export const maxContacts = 500;
const aliases = {
  name: [
    "partyname",
    "ledgername",
    "accountname",
    "nameofledger",
    "nameofaccount",
    "nameofparty",
    "name",
    "customername",
    "suppliername",
    "vendorname",
    "businessname",
    "companyname",
    "mailingname",
    "particulars",
    "party",
    "ledger",
    "account",
  ],
  role: [
    "role",
    "partytype",
    "contacttype",
    "parentgroup",
    "accountgroup",
    "accountgroupname",
    "parentgroupname",
    "ledgergroup",
    "groupname",
    "undergroup",
    "groupunder",
    "under",
    "group",
    "parent",
    "type",
  ],
  phone: [
    "mobile",
    "mobileno",
    "mobileno1",
    "mobilenumber",
    "phone",
    "mobno",
    "mobilephone",
    "phoneno1",
    "phoneno",
    "phonenumber",
    "contactno",
    "contactnumber",
    "telephone",
    "telno",
    "tel",
  ],
  email: ["email", "emailid", "emailaddress", "mailid"],
  taxId: [
    "gstin",
    "gstinuin",
    "gstinuinnumber",
    "gstinno",
    "gstno",
    "gstnumber",
    "taxid",
    "gstregistrationno",
    "gstinnumber",
    "gstinuinno",
    "gst",
  ],
  address: [
    "address",
    "billingaddress",
    "mailingaddress",
    "partyaddress",
    "fulladdress",
    "address1",
    "addressline1",
  ],
};

function normalized(value: string) {
  return value.toLowerCase().replace(/[\s./_():&-]+/g, "");
}

export function matchColumns(headers: string[]): Mapping {
  const keys = headers.map(normalized);
  function match(field: keyof Contact) {
    for (const alias of aliases[field]) {
      const index = keys.indexOf(alias);
      if (index >= 0) return keys.lastIndexOf(alias) === index ? index : -1;
    }
    return -1;
  }
  return {
    name: match("name"),
    role: match("role"),
    phone: match("phone"),
    email: match("email"),
    taxId: match("taxId"),
    address: match("address"),
  };
}

type CsvRow = { line: number; cells: string[] };
export type ContactCsv = { headers: string[]; rows: CsvRow[] };

function delimiter(text: string) {
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === "," || char === ";" || char === "\t")) return char;
    if (!quoted && char === "\n") break;
  }
  return ",";
}

export function parseCsvTable(source: string, maxRows: number, maxColumns: number): ContactCsv {
  if (source.includes("\0")) throw new Error("Save the file as UTF-8 CSV and try again.");
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const directive = /^sep=([,;\t])\n/i.exec(text);
  const separator = directive?.[1] ?? delimiter(text.replace(/^(?: *\n)+/, ""));
  let line = directive ? 2 : 1;
  let start = line;
  let cell = "";
  let cells: string[] = [];
  let quoted = false;
  let closed = false;
  const records: CsvRow[] = [];
  for (let i = directive?.[0].length ?? 0; i <= text.length; i++) {
    const char = text[i] ?? "\n";
    if (cell.length > 32768) throw new Error(`Check the unusually long field on line ${start}.`);
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        if (char === "\n") line++;
        cell += char;
      }
    } else if (char === separator || char === "\n") {
      cells.push(cell.trim());
      if (cells.length > maxColumns)
        throw new Error(`Keep at most ${maxColumns} columns in your CSV.`);
      cell = "";
      closed = false;
      if (char === "\n") {
        if (cells.some(Boolean)) records.push({ line: start, cells });
        if (records.length > maxRows + 1)
          throw new Error(`Include at most ${maxRows} data rows in your CSV.`);
        cells = [];
        start = ++line;
      }
    } else if (char === '"' && !closed && !cell.trim()) {
      quoted = true;
    } else if (char === '"' || (closed && char.trim())) {
      throw new Error(`Check the quotation marks on line ${line}.`);
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error(`Close the quoted field starting on line ${start}.`);
  const [header, ...rows] = records;
  if (!header || !rows.length) throw new Error("Include a header and at least one data row.");
  const headers = header.cells;
  const uneven = rows.find((row) => row.cells.length !== headers.length);
  if (uneven)
    throw new Error(
      `Line ${uneven.line} has ${uneven.cells.length} columns. Expected ${headers.length}. Check separators and quotes.`,
    );
  return { headers, rows };
}

export function parseContactCsv(source: string) {
  return parseCsvTable(source, maxContacts, 128);
}

function contactRole(value: string): Contact["role"] | undefined {
  const key = normalized(value);
  if (
    [
      "customer",
      "customers",
      "debtor",
      "debtors",
      "sundrydebtor",
      "sundrydebtors",
      "buyer",
    ].includes(key)
  )
    return "customer";
  if (
    [
      "supplier",
      "suppliers",
      "vendor",
      "vendors",
      "creditor",
      "creditors",
      "sundrycreditor",
      "sundrycreditors",
    ].includes(key)
  )
    return "supplier";
  if (["both", "customersupplier", "customerandsupplier", "suppliercustomer"].includes(key))
    return "both";
  return undefined;
}

export function previewContacts(
  csv: ContactCsv,
  mapping: Mapping,
  fallback: Contact["role"] | "",
  existing: readonly Party[],
) {
  const columns = Object.values(mapping).filter((index) => index >= 0);
  const names = new Map(existing.map((party) => [party.name.trim().toLowerCase(), 0]));
  const taxes = new Map(existing.map((party) => [party.taxId.trim().toUpperCase(), 0]));
  const parties: Contact[] = [];
  const rows = csv.rows.map(({ line, cells }) => {
    const read = (field: keyof Contact) => cells[mapping[field]] ?? "";
    const name = read("name");
    const rawRole = read("role");
    const role = rawRole ? contactRole(rawRole) : fallback;
    const phone = read("phone");
    const email = read("email");
    const address = read("address");
    const taxId = read("taxId").toUpperCase();
    const { kind, message, state } = inspectGstin(taxId);
    const issues: string[] = [];
    function checkDuplicate(seen: Map<string, number>, value: string, label: string) {
      if (!value) return;
      const previous = seen.get(value);
      if (previous === undefined) seen.set(value, line);
      else
        issues.push(
          previous ? `${label} matches line ${previous}` : `${label} already in Contacts`,
        );
    }
    if (!name) issues.push("Name is required");
    if (name.length > 160) issues.push("Name exceeds 160 characters");
    if (!role) issues.push(rawRole ? "Unknown role or group" : "Choose a role");
    if (phone.length > 50) issues.push("Phone exceeds 50 characters");
    if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+$/.test(email)))
      issues.push("Check email");
    if (address.length > 2000) issues.push("Address exceeds 2,000 characters");
    if (kind === "invalid") issues.push(message);
    checkDuplicate(names, name.toLowerCase(), "Name");
    checkDuplicate(taxes, taxId, "GSTIN");
    const details = { name, phone, email, address, taxId };
    if (role && !issues.length) parties.push({ ...details, role });
    return { line, ...details, role: role || rawRole, gstin: { kind, message, state }, issues };
  });
  const problems = rows.filter((row) => row.issues.length);
  let error = "";
  if (csv.headers[mapping.name] === undefined) error = "Select a name column.";
  else if (new Set(columns).size !== columns.length) error = "Use each CSV column only once.";
  else if (problems.length)
    error = "Fix every flagged line in the CSV or adjust the mapping before importing.";
  // Leave room for the company, revision, request ID and command wrapper in the 1 MiB request.
  else if (new TextEncoder().encode(JSON.stringify(parties)).length > 1024 * 1024 - 1024)
    error = "This batch exceeds the local save limit. Split it into smaller files.";
  return { rows, problems, error, parties: error ? [] : parties };
}
