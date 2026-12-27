import { expect, it } from "vite-plus/test";
import { parse2BJson } from "./gstr2bJson.ts";

const gstin = "27ABCCE9876F1Z6";
const supplier = { ctin: "27ABCCE1234F1Z2", supprd: "032026" };
const tax = { txval: 100, igst: 0, cgst: 9, sgst: 9.01, cess: 0 };
const invoice = {
  ...tax,
  val: 118.01,
  inum: "A/01",
  dt: "31-03-2026",
  typ: "R",
  rev: "N",
  itcavl: "Y",
};
function read(inv = {}, summary = {}, data = {}) {
  return parse2BJson(
    JSON.stringify({
      data: {
        gstin,
        rtnprd: "032026",
        cpsumm: { b2b: [{ ...supplier, ...tax, ttldocs: 1, ...summary }] },
        docdata: {
          b2b: [{ ...supplier, trdnm: 'Demo, "Co"', inv: [{ ...invoice, ...inv }] }],
          cdnr: [{}],
        },
        ...data,
      },
    }),
    gstin,
    "2026-03",
  );
}

it("keeps invoice amounts in paise and flags unavailable ITC and excluded sections", () => {
  const { rows, warning } = read({ itcavl: "N" });
  expect(rows[0]).toMatchObject({
    supplier: 'Demo, "Co"',
    total: 11801n,
    sgst: 901n,
    reference: "A/01",
  });
  expect(warning).toContain("1 marked ITC unavailable");
  expect(warning).toContain("cdnr");
});

it("rejects wrong recipients, months and incomplete statements", () => {
  expect(() => read({}, {}, { gstin: supplier.ctin })).toThrow(/Recipient/);
  expect(() => read({}, {}, { rtnprd: "042026" })).toThrow(/period/);
  expect(() => read({}, { ttldocs: 2 })).toThrow(/counts/);
  expect(() => read({}, { igst: 1 })).toThrow(/summary/);
  expect(() => read({}, {}, { filecnt: 2 })).toThrow();
  expect(() => read({}, {}, { cpsumm: undefined })).toThrow();
  expect(() => parse2BJson("{", gstin, "2026-03")).toThrow(/Invalid JSON/);
});

it("rejects unsupported and invalid invoices atomically", () => {
  for (const inv of [
    { typ: "DE" },
    { rev: "Y" },
    { dt: "31-02-2026" },
    { inum: "!" },
    { itcavl: undefined },
    { cess: null },
    { val: 1.001 },
    { txval: -1 },
  ])
    expect(() => read(inv)).toThrow();
});
