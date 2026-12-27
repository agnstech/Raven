import { dailyQueue, readReviewed } from "./followUp";
import { expect, it } from "vite-plus/test";
import { ageingCsv, ageingReport, reminder } from "./ageing";
import { defaultTemplate, emptyDetails, type Invoice, type Party } from "./books";
import { invoiceSummary } from "./financialStatements";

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
    invoice("credited", { paid: 0, credited: 1000 }),
    invoice("mixed", { paid: 499, credited: 501 }),
    invoice("excess", { paid: 1050 }),
    invoice("purchase", { kind: "purchase", paid: 100, credited: 200 }),
  );
  const books = { invoices, parties: [party] };
  const report = ageingReport(books, "sale", asOf);
  expect(report.amounts).toEqual([1002, 1002, 1002, 1002, 501]);
  expect(report.rows).toHaveLength(1);
  expect(report.rows[0]!.amounts).toEqual(report.amounts);
  expect(report.total).toBe(4509);
  expect(report.overdue).toBe(3507);
  const payables = ageingReport(books, "purchase", asOf);
  expect(payables.total).toBe(700);
  expect(ageingCsv(payables)).toContain('"10.00","1.00","2.00","7.00"');
});

it("reconciles sales by invoice month without treating credit notes as cash collected", () => {
  const invoices = [
    invoice("mixed", { paid: 200, credited: 300, dueDate: "2024-03-31" }),
    invoice("settled", { paid: 0, credited: 1000 }),
    invoice("legacy", { paid: 400 }),
    invoice("draft", { status: "draft" }),
    invoice("void", { status: "void" }),
  ];
  const report = ageingReport({ invoices, parties: [party] }, "sale", asOf);
  const totals = invoiceSummary(invoices, asOf);
  expect(totals).toEqual({ net: 1700, paid: 600, credited: 1300, open: 1100, overdue: 500 });
  expect(report.total).toBe(totals.open);
  expect(report.overdue).toBe(totals.overdue);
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
    invoices: [invoice("1", { reference: "\t+ORDER", credited: 150 }), invoice("2")],
  };
  const report = ageingReport(books, "sale", asOf, "order");
  const csv = ageingCsv(report);
  expect(csv).toContain('"\'  =1+2,""Shop"""');
  expect(csv).toContain('"\'\t+ORDER"');
  expect(csv).toContain('"10.00","4.99","1.50","3.51"');
  expect(csv).not.toContain("INV-2");
  const draft = reminder(report.rows[0]!, "Company", asOf);
  expect(draft).toContain("INV-1");
  expect(draft).not.toContain("INV-2");
  expect(draft).toContain("₹3.51");
});

it("keeps the selected age band, contact details, reminder and CSV in sync", () => {
  const books = {
    parties: [party],
    invoices: [
      invoice("current"),
      invoice("late", { dueDate: "2024-03-30", reference: "A-77" }),
      invoice("older", { dueDate: "2024-03-01" }),
    ],
  };
  const overdue = ageingReport(books, "sale", asOf, "", "Overdue");
  expect(overdue.total).toBe(1002);
  expect(overdue.rows[0]?.lines).toHaveLength(2);
  const band = ageingReport(books, "sale", asOf, "", "31–60 days");
  expect(band.total).toBe(501);
  expect(ageingCsv(band)).toContain("INV-older");
  expect(ageingCsv(band)).not.toContain("INV-late");
  const draft = reminder(band.rows[0]!, "Company", asOf, true);
  expect(draft).toContain("selected documents");
  expect(draft).not.toContain("INV-current");
  expect(ageingReport(books, "sale", asOf, "A-77", "31–60 days").rows).toHaveLength(0);
});

it("queues only overdue sales, largest unpaid balance first, and refreshes after settlement", () => {
  const other = { ...party, id: "other" };
  const dueDate = "2024-03-01";
  const invoices = [
    invoice("current"),
    invoice("purchase", { kind: "purchase", dueDate }),
    invoice("one", { dueDate }),
    invoice("two", { dueDate, party: other, partyId: other.id, paid: 0 }),
  ];
  const books = { invoices, parties: [party, other] };
  expect(dailyQueue(books, asOf, []).pending.map((row) => [row.party.id, row.total])).toEqual([
    ["other", 1000],
    ["p", 501],
  ]);
  expect(dailyQueue(books, asOf, ["other"]).pending).toHaveLength(1);
  invoices[2]!.credited = 501;
  expect(dailyQueue(books, asOf, ["other"]).pending).toHaveLength(0);
});

it("holds reminders until unapplied sales advances are resolved", () => {
  const advance = {
    kind: "sale" as const,
    partyId: party.id,
    id: "a",
    date: asOf,
    reference: "",
    amount: 500,
    method: "cash" as const,
    events: [],
    reversed: false,
  };
  const books = {
    parties: [party],
    invoices: [invoice("one", { dueDate: "2024-03-01" })],
    advances: [advance],
  };
  expect(dailyQueue(books, asOf, [])).toEqual({ held: 1, pending: [] });
  advance.reversed = true;
  expect(dailyQueue(books, asOf, []).pending).toHaveLength(1);
});

it("expires reviewed customers on the next local date and ignores invalid storage", () => {
  const raw = JSON.stringify({ date: asOf, ids: ["p"] });
  expect(readReviewed(raw, asOf)).toEqual(["p"]);
  expect(readReviewed(raw, "2024-04-02")).toEqual([]);
  expect(readReviewed("{", asOf)).toEqual([]);
});
