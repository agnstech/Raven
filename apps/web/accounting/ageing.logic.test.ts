import { expect, it } from "vite-plus/test";
import { ageingCsv, ageingReport, reminder } from "./ageing";
import { defaultTemplate, emptyDetails, type Invoice, type Party } from "./books";

const party: Party = { ...emptyDetails, id: "p", role: "both", name: "Example" };
const asOf = "2024-04-01";
function invoice(id: string, options: Partial<Invoice> = {}): Invoice {
  return {
    id,
    number: "INV-" + id,
    date: "2023-12-01",
    dueDate: asOf,
    reference: "",
    notes: "",
    party,
    partyId: party.id,
    items: [],
    company: { ...emptyDetails, id: "c", prefix: "INV", template: defaultTemplate },
    kind: "sale",
    status: "issued",
    total: 1000,
    subtotal: 1000,
    tax: 0,
    paid: 499,
    ...options,
  };
}

it("ages only the unpaid portion of issued invoices once across the leap-day boundaries", () => {
  const invoices = [-1, 0, 1, 30, 31, 60, 61, 90, 91].map((days) =>
    invoice(String(days), {
      dueDate: new Date(Date.parse(asOf) - days * 86400000).toISOString().slice(0, 10),
    }),
  );
  invoices.push(
    invoice("draft", { status: "draft" }),
    invoice("void", { status: "void" }),
    invoice("future", { date: "2024-04-02", dueDate: "2024-04-02" }),
    invoice("settled", { paid: 1000 }),
    invoice("excess", { paid: 1050 }),
    invoice("purchase", { kind: "purchase", paid: 100 }),
  );
  const books = { invoices, parties: [party] };
  const report = ageingReport(books, "sale", asOf);
  expect(report.amounts).toEqual([1002, 1002, 1002, 1002, 501]);
  expect(report.rows).toHaveLength(1);
  expect(report.rows[0]!.amounts).toEqual(report.amounts);
  expect(report.total).toBe(4509);
  expect(report.overdue).toBe(3507);
  expect(ageingReport(books, "purchase", asOf).total).toBe(900);
});

it("keeps contacts with the same display name separate in totals and reminders", () => {
  const other = { ...party, id: "second" };
  const report = ageingReport(
    {
      parties: [party, other],
      invoices: [
        invoice("current", { paid: 0 }),
        invoice("late", { party: other, partyId: other.id, dueDate: "2024-03-31" }),
      ],
    },
    "sale",
    asOf,
  );
  expect(report.total).toBe(1501);
  expect(report.rows.map(({ party, overdue }) => [party.id, overdue])).toEqual([
    ["second", 501],
    ["p", 0],
  ]);
  expect(reminder(report.rows[0]!, "Company", asOf)).not.toContain("INV-current");
});

it("keeps filtered reminders and CSV in sync and escapes spreadsheet formulas", () => {
  const books = {
    parties: [{ ...party, name: '  =1+2,"Shop"' }],
    invoices: [invoice("1", { reference: "\t+ORDER" }), invoice("2")],
  };
  const report = ageingReport(books, "sale", asOf, "order");
  const csv = ageingCsv(report);
  expect(csv).toContain('"\'  =1+2,""Shop"""');
  expect(csv).toContain('"\'\t+ORDER"');
  expect(csv).toContain('"10.00","4.99","5.01"');
  expect(csv).not.toContain("INV-2");
  const draft = reminder(report.rows[0]!, "Company", asOf);
  expect(draft).toContain("INV-1");
  expect(draft).not.toContain("INV-2");
  expect(draft).toContain("₹5.01");
});
