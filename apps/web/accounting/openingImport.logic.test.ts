import { expect, it } from "vite-plus/test";
import { openingSample, previewOpenings } from "./openingImport.ts";
import type { Voucher } from "./vouchers.ts";

const header = "Account,Debit,Credit\n";

it("imports the sample and counts only the account side of each opening", () => {
  expect(previewOpenings(openingSample, { vouchers: [] })).toEqual({
    rows: [
      { line: 2, account: "Cash", debit: 250000, credit: 0 },
      { line: 3, account: "Capital", debit: 0, credit: 250000 },
    ],
    totalDebit: 250000n,
    totalCredit: 250000n,
  });
});

it("resolves quoted ledger names and grouped rupees with physical line numbers", () => {
  const result = previewOpenings(
    '\uFEFF"Account",Debit,Credit\r\n\r\n"पुणे, ""A""","12,34,567.89",0\r\n' +
      " term   loan ,0.00,123.4\r\nPartner,,0.01\r\n",
    {
      vouchers: [],
      customAccounts: [
        { id: "1", name: 'पुणे, "A"', group: "Other assets" },
        { id: "2", name: "Term loan", group: "Other liabilities" },
        { id: "3", name: "Partner", group: "Capital" },
      ],
    },
  );
  expect(result).toEqual({
    rows: [
      { line: 3, account: 'पुणे, "A"', debit: 123456789, credit: 0 },
      { line: 4, account: "Term loan", debit: 0, credit: 12340 },
      { line: 5, account: "Partner", debit: 0, credit: 1 },
    ],
    totalDebit: 123456789n,
    totalCredit: 12341n,
  });
});

it("keeps exact paise even when the combined total exceeds the safe integer limit", () => {
  const result = previewOpenings(header + "Bank,90071992547409.91,\nCash,0.02,", { vouchers: [] });
  expect(result.rows[0]?.debit).toBe(Number.MAX_SAFE_INTEGER);
  expect(result.totalDebit).toBe(9007199254740993n);
  expect(result.totalCredit).toBe(0n);
});

it("excludes archived, unknown, ineligible and wrong-side accounts without changing books", () => {
  const result = previewOpenings(
    header +
      [
        "Old deposit,1,",
        "New ledger,2,",
        "Opening equity,,3",
        "Expenses,4,",
        "Sales,,5",
        "Rent,6,",
        "Other income,,7",
        "Cash,,8",
        "Other liabilities,9,",
        "Capital,10,",
        ",11,",
        "Other assets,12,",
      ].join("\n"),
    {
      vouchers: [],
      customAccounts: [
        { id: "1", name: "Old deposit", group: "Other assets", archived: true },
        { id: "2", name: "Rent", group: "Expenses" },
      ],
    },
  );
  expect(result.rows.filter((row) => !row.error)).toEqual([
    { line: 13, account: "Other assets", debit: 1200, credit: 0 },
  ]);
  expect(result.rows[0]?.error).toMatch(/archived/i);
  expect(result.rows[1]?.error).toMatch(/unknown/i);
  expect(result.rows[7]?.error).toMatch(/debit/i);
  expect(result.rows[8]?.error).toMatch(/credit/i);
  expect(result.totalDebit).toBe(1200n);
  expect(result.totalCredit).toBe(0n);
});

it("flags both duplicate lines and live openings but permits reversed openings and journals", () => {
  const opening: Voucher = {
    id: "1",
    date: "2024-04-01",
    kind: "opening",
    memo: "Opening",
    reference: "",
    lines: [
      { account: "Opening equity", debit: 100, credit: 0 },
      { account: "Capital", debit: 0, credit: 100 },
    ],
  };
  const result = previewOpenings(header + "Cash,1,\n cash ,2,\nCAPITAL,,3\nBank,4,", {
    vouchers: [
      opening,
      {
        ...opening,
        id: "2",
        kind: "journal",
        lines: [
          { account: "Bank", debit: 100, credit: 0 },
          { account: "Capital", debit: 0, credit: 100 },
        ],
      },
    ],
  });
  expect(result.rows[0]?.error).toMatch(/duplicate.*3/i);
  expect(result.rows[1]?.error).toMatch(/duplicate.*2/i);
  expect(result.rows[2]?.error).toMatch(/already/i);
  expect(result.totalDebit).toBe(400n);
  expect(result.totalCredit).toBe(0n);
  expect(
    previewOpenings(header + "Capital,,3", { vouchers: [{ ...opening, reversed: true }] })
      .totalCredit,
  ).toBe(300n);
});

it("never treats a bad cell as a blank, rounds amounts or accepts formulas", () => {
  for (const record of [
    "Cash,,",
    "Cash,0,0.00",
    "Cash,1,2",
    "Cash,1,invalid",
    "Cash,1.001,",
    "Cash,90071992547409.92,",
    'Cash,"1,23,45",',
    "Cash,1e3,",
    "Cash,₹20,",
    "Cash,-5,",
    "Cash,+5,",
    'Cash," =1+1",',
    "Cash,10,@SUM(A1)",
    '"=Cash",1,',
  ]) {
    const result = previewOpenings(header + record, { vouchers: [] });
    expect(result.rows[0]?.error, record).toBeTruthy();
    expect(result.totalDebit).toBe(0n);
    expect(result.totalCredit).toBe(0n);
  }
});

it("throws on bad headers, missing records, malformed CSV and invalid text", () => {
  for (const text of [
    "",
    header,
    "Account,Credit,Debit\nBank,1,",
    "Account,Debit,Debit\nBank,1,",
    header + "Bank,1",
    header + "Bank,1,000,",
    header + 'Bank,"10"x,',
    header + '"Bank,1,',
    header + 'Ba"nk,1,',
    header + "Bank,1,\0",
    header + "Ba\uFFFDnk,1,",
  ]) {
    expect(() => previewOpenings(text, { vouchers: [] }), text).toThrow(Error);
  }
});

it("accepts 500 balances and rejects an oversized file without truncation", () => {
  const customAccounts = Array.from({ length: 500 }, (_, i) => ({
    id: String(i),
    name: "Deposit " + i,
    group: "Other assets" as const,
  }));
  const text = header + customAccounts.map(({ name }) => name + ",1,").join("\n");
  const books = { vouchers: [], customAccounts };
  expect(previewOpenings(text, books).totalDebit).toBe(50000n);
  expect(() => previewOpenings(text + "\nCash,1,", books)).toThrow(/500/);
});

it("reads spreadsheet separators without losing grouped rupees or source lines", () => {
  for (const sep of [";", "\t"]) {
    const source = [
      "sep=" + sep,
      ["Account", "Debit", "Credit"].join(sep),
      ["Cash", "1,23,456.78", ""].join(sep),
    ].join("\r\n");
    const result = previewOpenings(source, { vouchers: [] });
    expect(result.rows[0]).toMatchObject({ line: 3, debit: 12345678 });
  }
  expect(() => previewOpenings(header + '"Ca\nsh",1,', { vouchers: [] })).toThrow(/one line/);
});
