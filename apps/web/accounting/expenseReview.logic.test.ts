import { expect, it } from "vite-plus/test";
import { reviewExpenses } from "./expenseReview";
import type { Voucher } from "./vouchers";

function expense(id: string, amount = 10_000, account = "Expenses", from = "Bank"): Voucher {
  return {
    id,
    kind: "expense",
    date: "2026-05-12",
    reference: "",
    memo: "Stationery refill",
    lines: [
      { account: from, debit: 0, credit: amount },
      { account, debit: amount, credit: 0 },
    ],
  };
}

it("groups matching references or unreferenced memos without merging conflicting evidence", () => {
  const a = { ...expense("a"), reference: "AB  123" };
  const b = { ...expense("b"), reference: " ab 123 ", memo: "Another description" };
  const c = expense("c");
  const d = { ...expense("d"), memo: " STATIONERY   refill ", reference: " " };
  const { findings, checked } = reviewExpenses([
    a,
    b,
    c,
    d,
    { ...expense("e"), reference: "AB-123" },
    { ...expense("f"), memo: "Postage" },
    { ...expense("g"), date: "2026-05-11" },
    expense("h", 10_001),
    expense("i", 10_000, "Printing"),
    expense("j", 10_000, "Expenses", "Cash"),
    { ...expense("k"), reversed: true },
    { ...expense("l"), kind: "journal" },
    { ...expense("m"), lines: [{ account: "Bank", debit: 0, credit: 10_000 }] },
  ]);
  expect(checked).toBe(10);
  expect(findings.map((row) => row.vouchers)).toEqual([
    [c, d],
    [a, b],
  ]);
});

const earlier = [40_000, 9_000, 10_001, 11_000, 8_000, 10_000].map((amount, i) => ({
  ...expense(String(i), amount, "Travel"),
  date: "2026-05-0" + (i + 1),
}));

it("uses the most recent five earlier expenses on the account and keeps overlapping flags together", () => {
  const high = expense("high", 30_000, "Travel", "Cash");
  const copy = { ...high, id: "copy", lines: high.lines.toReversed() };
  const input = [
    high,
    ...earlier.toReversed(),
    expense("below", 29_999, "Travel"),
    copy,
    expense("unrelated", 100_000),
    { ...expense("later", 50_000, "Travel"), date: "2026-05-13" },
  ];
  const before = structuredClone(input);
  expect(reviewExpenses(input).findings).toEqual([
    {
      account: "Travel",
      paidFrom: "Cash",
      amount: 30_000,
      highAgainstMedian: 10_000,
      vouchers: [high, copy],
    },
  ]);
  expect(input).toEqual(before);
});

it("does not fill missing history with reversed, other-account, journal or same-day vouchers", () => {
  const high = expense("high", 500_000, "Travel");
  expect(
    reviewExpenses([
      ...earlier.slice(0, 4),
      { ...earlier[4]!, reversed: true },
      { ...earlier[5]!, kind: "journal" },
      { ...expense("other"), date: "2026-05-09" },
      expense("peer", 9_000, "Travel"),
      high,
      { ...high, id: "reversed", reversed: true },
    ]).findings,
  ).toEqual([]);
});

it("collects a 100,000-voucher match once without generating pairs", () => {
  const base = expense("base");
  const vouchers = Array.from({ length: 100_000 }, (_, i) => ({ ...base, id: String(i) }));
  const { findings } = reviewExpenses(vouchers);
  expect(findings).toHaveLength(1);
  expect(findings[0]!.vouchers).toHaveLength(vouchers.length);
  expect(findings[0]!.vouchers.at(-1)).toBe(vouchers.at(-1));
});
