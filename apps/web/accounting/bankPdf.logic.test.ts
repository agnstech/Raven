import { parseStatement } from "./reconciliation";
import { expect, it } from "vite-plus/test";
import { passwordPrompt, parseBankPages } from "./bankPdf";

const line = (y: number, ...fields: string[]) =>
  fields.flatMap((text, i) => (text ? [{ text, x: i * 100, y, width: 40 }] : []));
const header = line(100, "Date", "Description", "Debit", "Credit", "Reference");
const debit = line(80, "18/04/2026", 'Fee, "cash"', "1,200.03", "", "001");
const credit = line(80, "2026-04-19", "Transfer", "", "500", "002");

it("rejects amounts spanning both PDF money headings even with one aligned edge", () => {
  const wide = debit.map((cell) => (cell.x === 200 ? { ...cell, width: 125 } : cell));
  expect(() => parseBankPages([[...header, ...wide]])).toThrow();
});

it("does not import unsigned CSV withdrawals as receipts", () => {
  for (const heading of ["DR/CR", "Cr Dr", "Debit/Credit", "Transaction Type", "Direction"]) {
    expect(() =>
      parseStatement(
        `\uFEFF\r\n"Date","Extra,\ncolumn",Description,"Amount","${heading}"\r\n2026-04-18,x,Fee,12,DR`,
      ),
    ).toThrow(/direction/);
  }
  expect(parseStatement("Date,Description,Amount,Balance\n2026-04-18,DR,-12,100")[0]?.amount).toBe(
    -1200,
  );
  expect(
    parseStatement("Date,Description,Debit,Credit,Type\n2026-04-18,Fee,12,,DR")[0]?.amount,
  ).toBe(-1200);
});

it("reads aligned pages in visual order with exact signed paise and references", () => {
  expect(parseBankPages([[...debit, ...header].reverse(), [...header, ...credit]])).toEqual([
    { date: "2026-04-18", description: 'Fee, "cash"', reference: "001", amount: -120003 },
    { date: "2026-04-19", description: "Transfer", reference: "002", amount: 50000 },
  ]);
});
it("rejects the entire document for a duplicate or incomplete page", () => {
  for (const page of [
    [],
    header,
    [...header, ...debit],
    credit,
    [...header, ...credit, ...line(60, "continued")],
    [...header, ...line(70, "31/02/2026", "Fee", "3", "4")],
    [...header, ...credit.map((c) => (c.x === 300 ? { ...c, x: 251 } : c))],
    [...header, ...credit, ...credit],
    [...line(100, "Date", "Description", "Amount"), ...line(80, "2026-04-18", "Fee", "-12")],
  ]) {
    expect(() => parseBankPages([[...header, ...debit], page])).toThrow();
  }
});
it("accepts signed amounts without inferring direction from narration", () => {
  expect(
    parseBankPages([
      [
        ...line(100, "Date", "Description", "Amount"),
        ...line(80, "2026-04-18", "Credit card", "-12"),
      ],
    ])[0]?.amount,
  ).toBe(-1200);
});

it("preserves password whitespace and cancels on a dismissed retry", async () => {
  const controller = new AbortController();
  const answers: (string | Error)[] = [];
  const prompt = passwordPrompt(
    async (retry) => (retry ? null : " attempt "),
    controller.signal,
    2,
  );
  const update = (value: string | Error) => answers.push(value);
  await prompt.respond(update, 1);
  expect(answers).toEqual([" attempt "]);
  expect(prompt.cancelled()).toBe(false);
  await prompt.respond(update, 2);
  expect(answers[1]).toBeInstanceOf(Error);
  expect(prompt.cancelled()).toBe(true);
  controller.abort();
  await prompt.respond(update, 1);
  expect(answers).toHaveLength(2);
});

it("settles a failed dialog and ignores a password returned after abort", async () => {
  const controller = new AbortController();
  const answers: (string | Error)[] = [];
  const update = (value: string | Error) => answers.push(value);
  await passwordPrompt(
    async () => {
      throw new Error("Dialog unavailable");
    },
    controller.signal,
    2,
  ).respond(update, 1);
  expect(answers[0]).toBeInstanceOf(Error);
  const retry = passwordPrompt(async () => "new password", controller.signal, 2);
  const pending = retry.respond(update, 2);
  controller.abort();
  await pending;
  expect(answers).toHaveLength(1);
});

it("checks forward or reverse running balances, optional value dates and page labels", () => {
  const page = (a: string, b: string) => [
    ...line(120, "Account Statement"),
    ...line(
      100,
      "Txn Date",
      "Value Date",
      "Narration",
      "Withdrawal Amt.",
      "Deposit Amt.",
      "Closing Balance",
    ),
    ...line(80, "18/04/2026", "18/04/2026", "Fee", "12.60", "", a),
    ...line(60, "19/04/2026", "19/04/2026", "Transfer", "", "500.01", b),
    ...line(30, "Page 1 of 1"),
  ];
  expect(parseBankPages([page("10", "510.01")]).map((r) => r.amount)).toEqual([-1260, 50001]);
  const reversed = page("10", "510.01").map((cell) => ({
    ...cell,
    y: cell.y === 80 ? 60 : cell.y === 60 ? 80 : cell.y,
  }));
  expect(parseBankPages([reversed])).toHaveLength(2);
  expect(() => parseBankPages([page("10", "22.60")])).toThrow(/balances/);
  expect(() => parseBankPages([page("10", "510.00")])).toThrow(/balances/);
  expect(() => parseBankPages([page("10", "")])).toThrow();
});
