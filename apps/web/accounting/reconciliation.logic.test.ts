import { assert, test } from "vite-plus/test";
import { exactBankMatches, reviewStatement, type BankEntry } from "./reconciliation.ts";

const row = { date: "2026-04-01", description: "Receipt", amount: 500, reference: "A" };
function entry(id: string, amount = 500): BankEntry {
  return {
    id,
    groupId: id,
    date: row.date,
    debit: amount,
    credit: 0,
    account: "Bank",
    invoiceId: "",
    partyId: "",
    memo: "Receipt",
  };
}
function select(rows: (typeof row)[], postings: BankEntry[], refs: [string, string][] = []) {
  const review = reviewStatement({ postings, reconciliations: [] }, rows);
  return exactBankMatches(review, new Map(refs), []);
}

test("collects unique signed matches across pages without submitting anything", () => {
  const rows = Array.from({ length: 105 }, (_, i) => ({ ...row, reference: "", amount: i + 1 }));
  const postings = rows.map(({ amount }) => entry(String(amount), amount));
  assert.equal(select(rows, postings).length, 105);
  assert.equal(select([{ ...row, amount: -500 }], [entry("a")]).length, 0);
  assert.deepEqual(select([row], [entry("a")], [["a", "a"]]), [{ ...row, postingId: "a" }]);
});

test("excludes duplicate rows, shared candidates and competing entries", () => {
  assert.deepEqual(select([row, row], [entry("a")]), []);
  assert.deepEqual(select([row, { ...row, reference: "B" }], [entry("a")]), []);
  assert.deepEqual(select([row], [entry("a"), entry("b")]), []);
});

test("conflicting and reused references stay out of the batch", () => {
  const postings = [entry("a"), entry("b", 600)];
  assert.deepEqual(select([row], postings, [["a", "B"]]), []);
  assert.deepEqual(select([row], postings, [["b", "A"]]), []);
  assert.deepEqual(
    select([row], postings, [
      ["a", "A"],
      ["b", "a"],
    ]),
    [],
  );
  assert.deepEqual(select([row, { ...row, amount: 600, reference: "a" }], postings), []);
});
