import { expect, it } from "vite-plus/test";
import { example2B, imsChoice, imsSnapshot, imsCsv, type ImsPlans } from "./gstrMatch.ts";
import { portalPaise } from "./gstWorkpapers.ts";
it("keeps missing or invalid amounts unknown and preserves signed paise", () => {
  for (const value of ["", " ", "1e3", "5.234", "1,000"]) expect(portalPaise(value)).toBeNull();
  expect(portalPaise("-0.05")).toBe(-5n);
  expect(portalPaise("0")).toBe(0n);
  expect(portalPaise("15.3")).toBe(1530n);
});
it("invalidates stale proposals and blocks duplicate and book-only groups", () => {
  const group = example2B("2026-02").find((g) => g.status === "Matched")!;
  const plans: ImsPlans = new Map([
    [group.key, { choice: "Accept", snapshot: imsSnapshot(group) }],
  ]);
  expect(imsChoice(group, plans)).toBe("Accept");
  expect(imsChoice({ ...group, books: [{ ...group.books[0]!, total: 0n }] }, plans)).toBe(
    "Unreviewed",
  );
  expect(imsChoice({ ...group, statement: [] }, plans)).toBeNull();
  expect(
    imsChoice({ ...group, statement: [...group.statement, ...group.statement] }, plans),
  ).toBeNull();
  const csv = imsCsv([group], plans, "2026-02", "=test", "Demo");
  expect(csv).toContain("Accept");
  expect(csv).toContain("'=test");
  expect(csv).toContain("no portal action");
});
import { deadline, filingKey, readHistory, validPeriod } from "./gstDashboard.ts";
it("isolates companies and users, preserves changes and leaves deadlines unset", () => {
  expect(filingKey("a", "b")).not.toBe(filingKey("b", "b"));
  expect(filingKey("a", "b")).not.toBe(filingKey("a", undefined));
  expect(deadline(undefined, "2026-04-01")).toBe("Due date unset");
  const first = {
    period: "2026-Q1",
    form: "GSTR-1",
    status: "Unknown",
    due: "2026-03-31",
    recorded: "2026-03-01T00:00:00Z",
  };
  const history = readHistory(JSON.stringify([{ ...first, status: "Filed" }, first]));
  expect(deadline(history[1], "2026-04-01")).toContain("Date passed");
  expect(deadline(history[0], "2026-04-01")).toBe("2026-03-31");
  expect(validPeriod("2026-13")).toBe(false);
  expect(() => readHistory(JSON.stringify([{ ...first, due: "2026-02-30" }]))).toThrow();
});
