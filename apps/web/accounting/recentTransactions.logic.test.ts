import { expect, it } from "vite-plus/test";
import type { AuditEvent, Invoice } from "./books";
import type { Note } from "./notes";
import {
  filterRecentTransactions,
  orderRecentTransactions,
  type RecentTransaction,
} from "./recentTransactions";
import type { Voucher } from "./vouchers";

const date = "2026-03-10";

function invoice(id: string, changes: Partial<Invoice> = {}): Invoice {
  return {
    id,
    kind: "sale",
    status: "issued",
    date,
    dueDate: "2026-03-15",
    total: 1_000,
    paid: 0,
    ...changes,
  } as Invoice;
}

function note(id: string, kind: Note["kind"]): Note {
  return {
    id,
    kind,
    invoiceId: "sale",
    date,
    number: id,
    reason: "",
    reversed: false,
    subtotal: 500,
    tax: 0,
    total: 500,
    lines: [],
  };
}

function auditEvent(target: string, revision: number): AuditEvent {
  return { target, revision, created: date, action: "", detail: "" };
}

const voucher: Voucher = {
  id: "expense",
  date,
  kind: "expense",
  memo: "Taxi",
  reference: "",
  lines: [],
};

const ids = (rows: RecentTransaction[]) => rows.map((row) => row.id);

it("keeps the exact leading rows when the preview skips sorting backdated and tied entries", () => {
  const invoices = Array.from({ length: 250 }, (_, i) =>
    invoice("row-" + i, { date: "2026-03-0" + ((i % 5) + 1) }),
  );
  const audit = invoices.slice(0, 170).map((row, i) => auditEvent(row.id, i + 1));
  audit.push(auditEvent("row-4", 171));
  const sorted = orderRecentTransactions(invoices, [voucher], [], audit);
  for (const limit of [1, 8, 20, 252]) {
    expect(orderRecentTransactions(invoices, [voucher], [], audit, limit)).toEqual(
      sorted.slice(0, limit),
    );
  }
});

it("orders same-day transactions by the last audit entry and preserves reverse insertion for ties", () => {
  const invoices = [
    invoice("sale"),
    invoice("purchase", { kind: "purchase" }),
    invoice("newer", { date: "2026-03-11" }),
    invoice("older", { date: "2026-03-09" }),
  ];
  const notes = [note("credit", "credit"), note("debit", "debit")];
  const audit = [
    auditEvent("sale", 1),
    auditEvent("expense", 2),
    auditEvent("sale", 3),
    auditEvent("older", 4),
  ];
  expect(ids(orderRecentTransactions(invoices, [voucher], notes, audit))).toEqual([
    "newer",
    "sale",
    "expense",
    "debit",
    "credit",
    "purchase",
    "older",
  ]);
});

it("keeps filter order, chart month precedence, and the overdue balance and date boundaries", () => {
  const rows = orderRecentTransactions(
    [
      invoice("sale", { paid: 500, credited: 250 }),
      invoice("purchase", { kind: "purchase", paid: 500, credited: 500 }),
      invoice("draft", { status: "draft" }),
      invoice("void", { status: "void" }),
      invoice("february", { date: "2026-02-10", dueDate: "2026-04-01" }),
    ],
    [voucher],
    [note("credit", "credit"), note("debit", "debit")],
    [],
  );
  const asOf = "2026-03-16";
  expect(ids(filterRecentTransactions(rows, "Drafts", "", asOf))).toEqual(["draft"]);
  expect(ids(filterRecentTransactions(rows, "Sales", "", asOf))).toEqual([
    "credit",
    "void",
    "draft",
    "sale",
    "february",
  ]);
  expect(ids(filterRecentTransactions(rows, "Purchases", "", asOf))).toEqual(["debit", "purchase"]);
  expect(ids(filterRecentTransactions(rows, "Vouchers", "", asOf))).toEqual(["expense"]);
  expect(ids(filterRecentTransactions(rows, "Overdue", "", "2026-03-15"))).toEqual([]);
  expect(ids(filterRecentTransactions(rows, "Overdue", "", asOf))).toEqual(["sale"]);
  expect(ids(filterRecentTransactions(rows, "Vouchers", "2026-03", asOf))).toEqual(["sale"]);
});
