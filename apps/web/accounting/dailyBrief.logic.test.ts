import { expect, it } from "vite-plus/test";
import { defaultTemplate, emptyDetails, money, type Books, type Invoice } from "./books";
import { dailyBrief } from "./dailyBrief";

const day = "2026-01-02";
const company = { ...emptyDetails, id: "c", prefix: "INV", template: defaultTemplate };
const party = { ...emptyDetails, id: "p", name: "Asha", role: "both" as const };
const invoice: Invoice = {
  id: "1",
  number: "1",
  company,
  party,
  partyId: party.id,
  kind: "sale",
  status: "issued",
  date: "2026-01-01",
  dueDate: day,
  reference: "",
  notes: "",
  items: [],
  subtotal: 10000,
  tax: 0,
  total: 10000,
  paid: 0,
};
function books(...invoices: Invoice[]): Books {
  return {
    company,
    companies: [company],
    parties: [party],
    revision: 1,
    invoices,
    notes: [],
    payments: [],
    postings: [],
    stockItems: [],
    audit: [],
    vouchers: [],
    reconciliations: [],
    quotations: [],
    orders: [],
  };
}

it("groups net balances by party and keeps collections separate from bills", () => {
  const data = books(
    invoice,
    { ...invoice, id: "2", dueDate: invoice.date, paid: 4000, credited: 1051 },
    { ...invoice, id: "3", kind: "purchase", paid: 9999 },
  );
  const reply = dailyBrief("What needs attention today?", data, day)!;
  expect(reply.text).toContain(`Collect: ${money(4949)} overdue, ${money(10000)} due today`);
  expect(reply.text).toContain(`Asha ${money(14949)}`);
  expect(reply.text).toContain(`Pay: ${money(0)} overdue, ${money(1)} due today`);
  expect(reply.links.map((link) => link.route)).toEqual([
    { page: "sales", filter: "Open" },
    { page: "purchases", filter: "Open" },
  ]);
});

it("excludes closed, unissued and future documents", () => {
  const data = books(
    { ...invoice, status: "draft" },
    { ...invoice, status: "void" },
    { ...invoice, paid: invoice.total },
    { ...invoice, credited: invoice.total },
    { ...invoice, dueDate: "2026-01-03" },
    { ...invoice, date: "2026-01-03" },
  );
  for (const query of ["Daily briefing", "What is due today?", "WHAT’S DUE TODAY?"]) {
    expect(dailyBrief(query, data, day)).toEqual(dailyBrief("Daily briefing", books(), day));
  }
  expect(dailyBrief("Daily briefing", data, day)?.text).toContain("Collect:");
  expect(dailyBrief("Send reminders for what is due today?", data, day)).toBeUndefined();
});

it("prioritizes overdue balances and limits each list to three parties", () => {
  const data = books(
    ...["A", "B", "C", "D"].map((id, index) => ({
      ...invoice,
      id,
      partyId: id,
      party: { ...party, id, name: "Party " + id },
      paid: 1000 * index,
      dueDate: id === "D" ? invoice.date : day,
    })),
  );
  const text = dailyBrief("Daily briefing", data, day)!.text;
  expect(text).toContain(`Party D ${money(7000)}, Party A ${money(10000)}, Party B ${money(9000)}`);
  expect(text).not.toContain("Party C");
});
