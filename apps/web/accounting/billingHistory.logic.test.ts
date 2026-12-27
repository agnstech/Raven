import { expect, it } from "vite-plus/test";
import type { Invoice } from "./books.ts";
import { billingHistory } from "./billingHistory.ts";
import { rateText } from "./inventory.ts";

function bill(rate: number, patch: Partial<Invoice> = {}) {
  return {
    status: "issued",
    kind: "sale",
    date: "2026-01-02",
    number: "INV9",
    partyId: "p",
    total: 5000,
    paid: 1000,
    credited: 500,
    items: [{ itemId: "i", unit: "kg", rate, quantity: 2, taxBps: 1800, description: "Rice" }],
    ...patch,
  } as Invoice;
}

it("matches issued prices by date, party, kind, item and unit and preserves paise", () => {
  const invoices = [
    bill(1234, { number: "INV10" }),
    bill(10),
    bill(20, { date: "2026-01-01" }),
    bill(30, { date: "2026-01-03" }),
    bill(40, { partyId: "q" }),
    bill(50, { kind: "purchase" }),
    bill(60, { status: "draft", number: "INV11" }),
    bill(70, { status: "void", number: "INV12" }),
  ];
  const history = billingHistory({ invoices, advances: [] }, "p", "sale", "2026-01-02");
  expect(rateText(history.lastPrice("i", "kg")!.rate)).toBe("12.34");
  expect(history.lastPrice("i", "g")).toBeUndefined();
  expect(history.lastPrice("other", "kg")).toBeUndefined();
  expect(history.outstanding).toBe(14000);
});

it("keeps supplier advances separate and allows zero prices on settled purchases", () => {
  const invoices = [bill(0, { kind: "purchase", paid: 4500 }), bill(500)];
  const advances = [
    {
      id: "a",
      kind: "purchase" as const,
      partyId: "p",
      date: "2026-01-01",
      amount: 500,
      method: "cash" as const,
      reference: "",
      events: [],
    },
  ];
  const history = billingHistory({ invoices, advances }, "p", "purchase", "2026-01-02");
  expect(history.outstanding).toBe(0);
  expect(history.advance).toBe(500);
  expect(history.lastPrice("i", "kg")?.rate).toBe(0);
  expect(
    billingHistory({ invoices, advances }, "p", "purchase", "").lastPrice("i", "kg"),
  ).toBeUndefined();
});

it("uses the same-day issue counter across company prefix changes", () => {
  const invoices = [bill(200, { number: "A-00010" }), bill(100, { number: "Z-00009" })];
  const history = billingHistory({ invoices, advances: [] }, "p", "sale", "2026-01-02");
  expect(history.lastPrice("i", "kg")?.rate).toBe(200);
});

it.each([0, 150])("suppresses a latest rate mixed with a second rate of %i", (rate) => {
  const latest = bill(200, { number: "INV-00010" });
  latest.items.push(...bill(rate).items, ...bill(200).items);
  const older = bill(100, { number: "INV-00009" });
  for (const invoices of [
    [older, latest],
    [latest, older],
  ]) {
    const history = billingHistory({ invoices, advances: [] }, "p", "sale", "2026-01-02");
    expect(history.lastPrice("i", "kg")).toBeUndefined();
  }
});

it("keeps a single suggested rate for repeated identical prices", () => {
  const latest = bill(200);
  latest.items.push(...bill(200).items);
  const history = billingHistory({ invoices: [latest], advances: [] }, "p", "sale", "2026-01-02");
  expect(history.lastPrice("i", "kg")?.rate).toBe(200);
});
