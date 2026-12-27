import JSZip from "jszip";
import { expect, it } from "vite-plus/test";
import { readBillWorkbook } from "./billWorkbook";

async function workbook(rows: string, date1904 = false, count = 1) {
  const zip = new JSZip();
  zip.file(
    "xl/workbook.xml",
    `<workbook xmlns:r="urn:relationships"><workbookPr date1904="${Number(date1904)}"/><sheets>${'<sheet name="Bill &amp; Co" r:id="r2"/>'.repeat(count)}</sheets></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r2" Target="/xl/worksheets/sheet7.xml"/></Relationships>',
  );
  zip.file(
    "xl/sharedStrings.xml",
    '<sst><si><r><t xml:space="preserve">00</t></r><r><t>17</t></r></si></sst>',
  );
  zip.file(
    "xl/styles.xml",
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="00000"/></numFmts><cellXfs><xf/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="9"/><xf numFmtId="10"/></cellXfs></styleSheet>',
  );
  zip.file("xl/worksheets/sheet7.xml", `<worksheet><sheetData>${rows}</sheetData></worksheet>`);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

it("preserves sparse positions, rich strings, whitespace and formatted identifiers", async () => {
  const bytes = await workbook(
    '<row r="3"><c r="B3" t="s"><v>0</v></c><c r="D3" t="inlineStr"><is><t xml:space="preserve"> 001 &amp; 02 </t></is></c><c s="3"><v>42</v></c></row>',
  );
  expect(await readBillWorkbook(bytes)).toEqual([
    { name: "Bill & Co", rows: [[], [], ["", "0017", "", " 001 & 02 ", "00042"]] },
  ]);
});

it("handles both date systems and the 1900 leap-year discontinuity", async () => {
  const rows = '<row><c s="1"><v>1</v></c><c s="2"><v>61.5</v></c></row>';
  expect((await readBillWorkbook(await workbook(rows)))[0]?.rows).toEqual([
    ["1900-01-01", "1900-03-01"],
  ]);
  expect((await readBillWorkbook(await workbook(rows, true)))[0]?.rows).toEqual([
    ["1904-01-02", "1904-03-02"],
  ]);
});

it.each([
  ["<row><c><f>1+1</f><v>2</v></c></row>", /formula/i],
  ['<row r="201"/>', /rows/i],
  ['<row hidden="1"><c><v>25</v></c></row>', /unhide/i],
  ['<row><c r="AO1"/></row>', /columns/i],
  ['<row><c t="s"><v>9</v></c></row>', /shared string/i],
  ["<row>", /XML/i],
] as const)("rejects invalid worksheet content %s", async (rows, reason) => {
  await expect(readBillWorkbook(await workbook(rows))).rejects.toThrow(reason);
});

it("bounds file size, sheet count and inflated XML separately", async () => {
  await expect(readBillWorkbook(new Uint8Array(3 * 1024 * 1024))).rejects.toThrow(/2 MB/);
  await expect(readBillWorkbook(new Uint8Array())).rejects.toThrow(/xlsx/);
  await expect(readBillWorkbook(await workbook("", false, 11))).rejects.toThrow(/10 sheets/);
  await expect(readBillWorkbook(await workbook(" ".repeat(2100000)))).rejects.toThrow(
    /decompression/,
  );
});

it("does not classify a workbook with a hidden second bill as a single sheet", async () => {
  const zip = await JSZip.loadAsync(await workbook("<row><c><v>1</v></c></row>"));
  const xml = await zip.file("xl/workbook.xml")!.async("string");
  zip.file(
    "xl/workbook.xml",
    xml.replace("</sheets>", '<sheet name="Other" state="veryHidden" r:id="r3"/></sheets>'),
  );
  const visible = await readBillWorkbook(await zip.generateAsync({ type: "uint8array" }));
  expect(visible).toHaveLength(1);
  expect(visible[0]?.otherSheets).toBe(true);
});

it("returns percentage points for GST rates", async () => {
  const bytes = await workbook('<row><c s="4"><v>0.18</v></c><c s="5"><v>0.075</v></c></row>');
  expect((await readBillWorkbook(bytes))[0]?.rows).toEqual([["18", "7.5"]]);
});
