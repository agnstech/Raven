import { expect, it } from "vite-plus/test";
import { matchColumns, parseContactCsv, previewContacts, template } from "./contactImport";

it("maps Tally and BUSY headers, preserves quoted text and leading zeroes, and ignores balances", () => {
  const csv = parseContactCsv(
    "\uFEFFLedger Name,Under,Mobile No.,E-mail ID,GSTIN/UIN,Address,Opening Balance\r\n" +
      '"Rai, ""A""",Sundry Debtors,0012345,a@example.org,27abcpa1234f1zf,"12, Hill\r\nPune",200\r\n' +
      "\r\nMitra,Sundry Creditors,,,,,0\r\n" +
      "Historic,Sundry Creditors,,,28ABCPA1234F1Z0,,0\r\n",
  );
  const preview = previewContacts(csv, matchColumns(csv.headers), "", []);
  expect(preview.rows.map((r) => r.line)).toEqual([2, 5, 6]);
  expect(preview.rows.map((row) => row.gstin.kind)).toEqual(["standard", "empty", "review"]);
  expect(preview.rows[0]?.gstin.state).toBe("Maharashtra");
  expect(preview.rows[2]?.gstin.state).toBe("Andhra Pradesh");
  expect(preview.problems).toEqual([]);
  expect(preview.parties).toEqual([
    {
      name: 'Rai, "A"',
      role: "customer",
      phone: "0012345",
      email: "a@example.org",
      taxId: "27ABCPA1234F1ZF",
      address: "12, Hill\nPune",
    },
    { name: "Mitra", role: "supplier", phone: "", email: "", taxId: "", address: "" },
    {
      name: "Historic",
      role: "supplier",
      phone: "",
      email: "",
      taxId: "28ABCPA1234F1Z0",
      address: "",
    },
  ]);
});

it("requires deliberate mapping of ambiguous columns and a role for missing values", () => {
  const csv = parseContactCsv("sep=;\r\nName;Name;Account Group\r\nA;B;\r\nC;D;Both");
  const auto = matchColumns(csv.headers);
  expect(previewContacts(csv, auto, "supplier", []).parties).toEqual([]);
  const mapping = { ...auto, name: 1 };
  expect(previewContacts(csv, mapping, "", []).parties).toEqual([]);
  expect(previewContacts(csv, { ...mapping, phone: 1 }, "both", []).parties).toEqual([]);
  expect(previewContacts(csv, mapping, "supplier", []).parties).toMatchObject([
    { name: "B", role: "supplier" },
    { name: "D", role: "both" },
  ]);
});

it("reads tab-delimited exports, including a blank first header and embedded separators", () => {
  const csv = parseContactCsv(
    '\tName of Ledger\tGroup Under\tAddress\n1\tDutta\tSundry Creditors\t"3, A; B\tC"',
  );
  const preview = previewContacts(csv, matchColumns(csv.headers), "", []);
  expect(preview.parties).toMatchObject([
    { name: "Dutta", role: "supplier", address: "3, A; B\tC" },
  ]);
});

it("blocks the entire batch for name and GSTIN collisions in Contacts and within the CSV", () => {
  const csv = parseContactCsv(
    "Party Name,GST No\n First ,27abcpa1234f1zf\nFIRST,\nOther,27ABCPA1234F1ZF\n old ,\nNext,09abcpa1234f1zd",
  );
  const result = previewContacts(csv, matchColumns(csv.headers), "customer", [
    {
      id: "1",
      name: "Old ",
      role: "both",
      taxId: "09ABCPA1234F1ZD",
      phone: "",
      address: "",
      email: "",
    },
  ]);
  expect(result.parties).toEqual([]);
  expect(result.problems.map((row) => row.issues)).toEqual([
    ["Name matches line 2"],
    ["GSTIN matches line 2"],
    ["Name already in Contacts"],
    ["GSTIN already in Contacts"],
  ]);
});

it("never silently substitutes a role for an unknown group or drops invalid data", () => {
  const csv = parseContactCsv(
    `${template}\nValid,Both,,,,\n,Cash,${"0".repeat(51)},bad,27ABCPA1234F1Z0,${"x".repeat(2001)}\n${"x".repeat(161)},Supplier,,,,`,
  );
  const result = previewContacts(csv, matchColumns(csv.headers), "customer", []);
  expect(result.parties).toEqual([]);
  expect(result.problems.map((row) => row.issues.length)).toEqual([6, 1]);
  expect(result.problems[0]?.gstin).toMatchObject({ kind: "invalid", state: "Maharashtra" });
  expect(result.problems[0]?.issues).toContain(result.problems[0]?.gstin.message);
});

it("rejects malformed quoting, shifted columns, binary content and empty lists", () => {
  for (const input of [
    'Name\n"unfinished',
    'Name\n"closed"x',
    'Name\nA"B',
    "Name,Phone\nA",
    "Name\nA,B",
    "Name\n\0",
    "Name\n,,",
  ]) {
    expect(() => parseContactCsv(input)).toThrow();
  }
});

it("accepts exactly 500 contacts and refuses oversized batches without truncation", () => {
  const data = "Name\n" + Array.from({ length: 500 }, (_, n) => "Shop " + n).join("\n");
  const csv = parseContactCsv(data);
  expect(previewContacts(csv, matchColumns(csv.headers), "supplier", []).parties).toHaveLength(500);
  expect(() => parseContactCsv(data + "\nExtra")).toThrow(/500/);
  const large = parseContactCsv(
    "Name,Address\n" + Array.from({ length: 200 }, (_, n) => n + "," + "क".repeat(2000)).join("\n"),
  );
  expect(previewContacts(large, matchColumns(large.headers), "both", []).parties).toEqual([]);
});

it("maps expanded account export headings without dropping phone zeroes", () => {
  const csv = parseContactCsv(
    "Account Name;Account Group Name;Mobile No. 1;GSTIN/UIN Number\nA;Sundry Creditors;001;27ABCPA1234F1ZF",
  );
  expect(previewContacts(csv, matchColumns(csv.headers), "", []).parties[0]).toMatchObject({
    name: "A",
    role: "supplier",
    phone: "001",
    taxId: "27ABCPA1234F1ZF",
  });
});
