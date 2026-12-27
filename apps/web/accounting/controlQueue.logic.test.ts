import { expect, it } from "vite-plus/test";
import { journalCheck, monthEnd, previousMonth } from "./monthClose";
import { controlQueue } from "./controlQueue";
import type { Books, Invoice, Posting } from "./books";
const date = "2024-02-29";
const lines = [
  { date, id: "a", groupId: "1", debit: 101, credit: 0 },
  { date, id: "b", groupId: "2", debit: 0, credit: 101 },
] as Posting[];
it("detects offsetting transaction errors, duplicate lines and invalid sides", () => {
  expect(monthEnd("2024-02")).toBe(date);
  expect(previousMonth("2025-01-31")).toBe("2024-12");
  expect(journalCheck(lines, date)).toMatchObject({
    balanced: false,
    differences: 2,
    debit: 101n,
    credit: 101n,
  });
  const pair = lines.map((l) => ({ ...l, groupId: "1" }));
  expect(journalCheck(pair, date).balanced).toBe(true);
  expect(
    journalCheck([...pair, pair[0]!, { ...pair[1]!, id: "c", debit: 101 }], date).invalid,
  ).toBe(2);
  expect(journalCheck([{ ...pair[0]!, date: "2024-03-01" }], date).balanced).toBe(true);
});
it("keeps unbilled goods in the close review until posted and respects the cutoff", () => {
  const movement = {
    date,
    number: "GR-01",
    id: "goods",
    status: "issued",
    kind: "purchase",
    quantities: [2],
    party: { name: "Office supplies" },
  };
  const order = { id: "order", fulfillments: [movement] };
  const draft = {
    id: "draft",
    date,
    kind: "purchase",
    party: movement.party,
    status: "draft",
    total: 100,
    fulfillment: { movementId: "goods", quantities: [2] },
  } as Invoice;
  const books = {
    orders: [order],
    postings: [],
    quotations: [],
    parties: [],
    vouchers: [],
    payments: [],
    notes: [],
    reconciliations: [],
    invoices: [draft],
  } as unknown as Books;
  const tasks = () =>
    controlQueue(books, "2024-03-02", "2024-03-02", "2024-02", true).groups.find(
      (g) => g.label === "Unbilled goods",
    )!.rows;
  expect(tasks()[0]?.route).toEqual({ page: "orders", id: "order" });
  draft.date = "2024-03-01";
  draft.status = "issued";
  expect(tasks()).toHaveLength(1);
  movement.status = "void";
  expect(tasks()).toHaveLength(0);
});
