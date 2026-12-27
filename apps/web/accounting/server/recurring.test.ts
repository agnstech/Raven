import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { emptyDetails, type Command } from "../books.ts";
import { mergeChanges } from "../changes.ts";
import type { Member } from "../members.ts";
import { dueRecurring, nextMonthlyDate } from "../recurring.ts";
import { Ledger } from "./ledger.ts";

NodeTest.test("monthly day survives February and a month-end anchor follows month ends", () => {
  NodeAssert.equal(nextMonthlyDate("2024-01-30"), "2024-02-29");
  NodeAssert.equal(nextMonthlyDate("2024-01-30", "2024-02-29"), "2024-03-30");
  NodeAssert.equal(nextMonthlyDate("2023-02-28"), "2023-03-31");
  NodeAssert.equal(nextMonthlyDate("2024-12-31"), "2025-01-31");
});

NodeTest.test(
  "only due, authorized monthly sales create drafts, atomically with the schedule",
  (t) => {
    const ledger = new Ledger(":memory:");
    t.after(() => ledger.close());
    let books = ledger.execute({
      companyId: null,
      revision: 0,
      requestId: "create",
      command: {
        type: "createCompany",
        details: { ...emptyDetails, name: "Shop", taxId: "29ACGPI2251K1ZJ" },
        prefix: "INV",
      },
    });
    const companyId = books.company!.id;
    let attempt = 0;
    function save(command: Command, role?: Member["role"]) {
      const request = {
        companyId,
        revision: books.revision,
        requestId: String(++attempt),
        command,
      };
      const member = role && { companyId, role, id: "staff", username: "Alex" };
      const result = ledger.execute(request, "changes-v1", member);
      NodeAssert.ok("kind" in result && result.kind === "changes-v1");
      books = mergeChanges(books, result);
      NodeAssert.deepEqual(
        JSON.parse(JSON.stringify(books)),
        JSON.parse(JSON.stringify(ledger.read(companyId))),
      );
      return request;
    }
    save({ type: "saveParty", party: { ...emptyDetails, name: "Trader", role: "both" } });
    const invoice = {
      partyId: books.parties[0]!.id,
      date: "2023-12-31",
      dueDate: "2024-01-15",
      kind: "sale" as const,
      reference: "PO-42",
      notes: "Monthly",
      items: [{ description: "Service", quantity: 2, rate: 500, taxBps: 0 }],
    };
    save({ type: "saveInvoice", invoice, issue: true });
    const id = books.invoices[0]!.id;
    const start = { type: "setRecurring", id, firstDate: "2024-01-31" } as const;
    const generate = { type: "generateRecurring", id, nextDate: start.firstDate } as const;
    NodeAssert.throws(() => save(start, "clerk"), /cannot/);
    NodeAssert.throws(() => save({ ...start, firstDate: invoice.date }), /after/);
    save(start);
    NodeAssert.throws(() => save(start), /already/);
    NodeAssert.deepEqual(dueRecurring(books.invoices, "2024-01-30"), []);
    NodeAssert.equal(dueRecurring(books.invoices, start.firstDate).length, 1);
    NodeAssert.throws(() => save(generate, "viewer"), /cannot/);
    const postings = books.postings.length;
    const request = save(generate);
    NodeAssert.equal(ledger.execute(request).invoices.length, 2);
    NodeAssert.throws(() => save(generate), /changed/);
    const draft = books.invoices[1]!;
    NodeAssert.equal(draft.status, "draft");
    NodeAssert.equal(draft.number, "");
    NodeAssert.equal(draft.reference, "");
    NodeAssert.equal(draft.paid, 0);
    NodeAssert.equal(draft.recurringSourceId, id);
    NodeAssert.equal(draft.recurring, undefined);
    NodeAssert.equal(draft.dueDate, "2024-02-15");
    NodeAssert.deepEqual(draft.items, books.invoices[0]!.items);
    NodeAssert.equal(books.postings.length, postings);
    NodeAssert.equal(books.invoices[0]!.recurring?.nextDate, "2024-02-29");
    NodeAssert.equal(books.audit.at(-1)?.target, draft.id);
    NodeAssert.throws(() => save({ ...start, id: draft.id }), /issued/);
    save({ type: "saveInvoice", id: draft.id, invoice: draft, issue: true });
    NodeAssert.throws(
      () => save({ ...start, id: draft.id, firstDate: "2024-02-29" }),
      /original invoice/,
    );
    save({ type: "setPeriodLock", through: "2024-02-29", reason: "Closed February" });
    NodeAssert.throws(() => save({ ...generate, nextDate: "2024-02-29" }), /locked/);
    save({ type: "cancelRecurring", id, nextDate: "2024-02-29" }, "accountant");
    NodeAssert.throws(() => save(start), /last generated/);
    save({ ...start, firstDate: "2099-01-31" });
    NodeAssert.throws(() => save({ ...generate, nextDate: "2099-01-31" }), /not due/);
    save({
      type: "saveInvoice",
      invoice: { ...invoice, kind: "purchase", date: "2024-03-01", dueDate: "2024-03-01" },
      issue: true,
    });
    NodeAssert.throws(() => save({ ...start, id: books.invoices.at(-1)!.id }), /sales/);
  },
);
