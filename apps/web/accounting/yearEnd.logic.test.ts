import { describe, expect, it } from "vite-plus/test";
import type { Posting } from "./books";
import { yearEnd } from "./yearEnd";

function line(
  date: string,
  account: string,
  amount: number,
  accountGroup?: Posting["accountGroup"],
): Posting {
  return {
    id: "line",
    groupId: "group",
    partyId: "",
    invoiceId: "",
    memo: "",
    date,
    account,
    ...(accountGroup ? { accountGroup } : {}),
    debit: Math.max(0, amount),
    credit: Math.max(0, -amount),
  };
}

describe("Opening balance worksheet", () => {
  it("uses the financial year for results, retains earlier profit and excludes later payments", () => {
    const y = yearEnd(
      [
        line("2024-03-31", "Bank", 20001),
        line("2024-03-31", "Sales", -20001),
        line("2024-04-01", "Receivables", 12543),
        line("2024-04-01", "Sales", -12543),
        line("2025-03-31", "Archived rent", 14000, "Expenses"),
        line("2025-03-31", "Bank", -14000),
        line("2025-04-01", "Bank", 12543),
        line("2025-04-01", "Receivables", -12543),
      ],
      "2025-03-31",
    );
    expect(y.from).toBe("2024-04-01");
    expect(y.next).toBe("2025-04-01");
    expect(y.result).toBe(-1457n);
    expect(y.rows).toEqual([
      { account: "Bank", amount: 6001n, derived: false },
      { account: "Receivables", amount: 12543n, derived: false },
      { account: "Accumulated profit / loss", amount: -18544n, derived: true },
    ]);
    expect(y.balanced).toBe(true);
  });
  it("carries a cumulative loss on the debit side and preserves custom liabilities beyond the safe integer range", () => {
    const value = Number.MAX_SAFE_INTEGER;
    const pair = [
      line("2024-05-12", "Expenses", value),
      line("2024-05-12", "Term loan", -value, "Other liabilities"),
    ];
    const y = yearEnd([...pair, ...pair], "2025-03-31");
    expect(y.debit).toBe(2n * BigInt(value));
    expect(y.credit).toBe(y.debit);
    expect(y.rows.at(-1)?.amount).toBe(y.debit);
    expect(y.rows[0]?.account).toBe("Term loan");
  });
});
