import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { availableAdvance } from "../advances.ts";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { mergeChanges } from "../changes.ts";
import { trialBalance, trialTotals } from "../financialStatements.ts";
import { Ledger, Problem } from "./ledger.ts";

const period = { from: "2024-04-01", to: "2025-03-31" };
const close = { type: "closeYear", through: period.to, reason: "Annual review complete" } as const;

function request(books: Books | null, command: Command) {
  return {
    companyId: books?.company?.id ?? null,
    revision: books?.revision ?? 0,
    requestId: NodeCrypto.randomUUID(),
    command,
  };
}

function setup(t: NodeTest.TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 2, 31, 12) });
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  function save(books: Books, command: Command) {
    return ledger.execute(request(books, command));
  }
  function reject(books: Books, command: Command, error: RegExp | typeof Problem = Problem) {
    NodeAssert.throws(() => save(books, command), error, command.type);
    NodeAssert.deepEqual(ledger.read(books.company!.id), books);
  }
  const initial = ledger.execute(
    request(null, {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Shop" },
      prefix: "INV",
    }),
  );
  const contact = save(initial, {
    type: "saveParty",
    party: { ...emptyDetails, name: "Buyer", role: "customer" },
  });
  const record = {
    type: "recordAdvance",
    kind: "sale",
    partyId: contact.parties[0]!.id,
    date: "2024-03-31",
    method: "bank",
    amount: 8000,
    reference: "",
  } as const;
  return { ledger, save, reject, record, funded: save(contact, record) };
}

NodeTest.test(
  "year close carries advances forward without posting or changing closed activity",
  (t) => {
    const { ledger, save, reject, record, funded } = setup(t);
    const billed = save(funded, {
      type: "saveInvoice",
      issue: true,
      invoice: {
        kind: "sale",
        partyId: record.partyId,
        date: period.from,
        dueDate: period.from,
        notes: "",
        reference: "",
        items: [{ description: "Goods", quantity: 1, rate: 10000, taxBps: 0 }],
      },
    });
    const id = funded.advances![0]!.id;
    const apply = {
      type: "applyAdvance",
      id,
      invoiceId: billed.invoices[0]!.id,
      date: period.to,
      amount: 2000,
      reference: "",
    } as const;
    const used = save(billed, apply);
    const original = request(used, close);
    const result = ledger.execute(original, "changes-v1");
    NodeAssert.ok("kind" in result && result.kind === "changes-v1");
    NodeAssert.deepEqual(result.edits, []);
    const closed = mergeChanges(used, result);
    NodeAssert.deepEqual(ledger.read(used.company!.id), closed);
    NodeAssert.deepEqual(ledger.execute(original), closed);
    NodeAssert.equal(closed.company!.lockedThrough, period.to);
    NodeAssert.equal(closed.revision, used.revision + 1);
    NodeAssert.equal(closed.audit.length, used.audit.length + 1);
    NodeAssert.equal(result.event.action, "closeYear");
    NodeAssert.equal(result.event.target, used.company!.id);
    NodeAssert.equal(result.event.revision, closed.revision);
    NodeAssert.ok(result.event.detail.includes(close.reason));
    NodeAssert.ok(result.event.detail.includes(period.to));
    NodeAssert.deepEqual(closed.postings, used.postings);
    const balances = trialBalance(closed.postings, period);
    NodeAssert.deepEqual(trialTotals(balances), {
      opening: { debit: 8000n, credit: 8000n },
      movement: { debit: 12000n, credit: 12000n },
      closing: { debit: 16000n, credit: 16000n },
    });

    const reverse = {
      type: "reverseAdvance",
      id,
      eventId: used.advances![0]!.events[0]!.id,
      reason: "Incorrect allocation",
    } as const;
    reject(closed, record, /locked/);
    reject(closed, apply, /locked/);
    reject(closed, reverse, /locked/);
    reject(
      closed,
      {
        type: "refundAdvance",
        id,
        date: period.to,
        method: "bank",
        amount: 100,
        reference: "",
      },
      /locked/,
    );

    const later = save(closed, { ...apply, date: "2025-04-01", amount: 6000 });
    NodeAssert.equal(availableAdvance(later.advances![0]!), 0);
    NodeAssert.equal(later.invoices[0]!.paid, 8000);
    NodeAssert.deepEqual(trialBalance(later.postings, period), balances);
    const next = trialBalance(later.postings, { from: "2025-04-01", to: "2026-03-31" });
    NodeAssert.equal(next.get("Other liabilities")!.opening, -6000n);
    NodeAssert.equal(next.get("Other liabilities")!.closing, 0n);

    const reopened = save(later, {
      type: "setPeriodLock",
      through: "",
      reason: "Review allocation",
    });
    const corrected = save(reopened, reverse);
    NodeAssert.equal(corrected.invoices[0]!.paid, 6000);
    NodeAssert.equal(availableAdvance(corrected.advances![0]!), 2000);
  },
);

NodeTest.test("only completed years with a reason can extend the lock", (t) => {
  const { save, reject, funded } = setup(t);
  for (const through of ["", "2024-12-31", "2026-03-31", "2027-03-31"]) {
    reject(funded, { ...close, through });
  }
  for (const reason of [" ", "x".repeat(301)]) reject(funded, { ...close, reason });
  const partial = save(funded, { type: "setPeriodLock", through: "2024-12-31", reason: "Q3" });
  const closed = save(partial, { ...close, reason: "x".repeat(300) });
  NodeAssert.equal(closed.company!.lockedThrough, period.to);
  reject(closed, close);
  reject(closed, { ...close, through: "2024-03-31" });
  reject(closed, { ...close, through: "" });
  reject(
    closed,
    { type: "reverseAdvance", id: funded.advances![0]!.id, reason: "Error" },
    /locked/,
  );
  t.mock.timers.tick(86_400_000);
  const next = save(closed, { ...close, through: "2026-03-31" });
  NodeAssert.equal(next.company!.lockedThrough, "2026-03-31");
});

NodeTest.test(
  "offsetting opening and movement errors block close even when closing balances agree",
  (t) => {
    const { ledger, reject, funded } = setup(t);
    // Split the two legs across the year boundary, which ordinary commands cannot do.
    ledger["db"]
      .prepare(
        "UPDATE entries SET data=json_set(data,'$.date',?) WHERE collection='postings' AND id=?",
      )
      .run(period.from, funded.postings[0]!.id);
    const damaged = ledger.read(funded.company!.id);
    const { opening, movement, closing } = trialTotals(trialBalance(damaged.postings, period));
    NodeAssert.notEqual(opening.debit, opening.credit);
    NodeAssert.notEqual(movement.debit, movement.credit);
    NodeAssert.equal(closing.debit, closing.credit);
    reject(damaged, close, /trial balance/i);
  },
);

NodeTest.test(
  "month close requires an owner, review, a completed month, and the reviewed revision",
  (t) => {
    const { ledger, save, reject, funded, record } = setup(t);
    const command = {
      type: "closeMonth",
      through: "2024-03-31",
      reviewed: true,
      reason: "Checked ledger and advances",
    } as const;
    reject(funded, { ...command, through: "2024-03-30" }, /completed month/);
    reject(funded, { ...command, through: "2026-03-31" }, /completed month/);
    reject(funded, { ...command, reason: " " });
    NodeAssert.throws(
      () =>
        ledger.execute(
          { ...request(funded, command), command: { ...command, reviewed: false } },
          false,
        ),
      /monthly review/,
    );
    NodeAssert.throws(
      () =>
        ledger.execute(request(funded, command), false, {
          id: "a",
          role: "accountant",
          companyId: funded.company!.id,
          username: "Accountant",
        }),
      /cannot make/,
    );
    const closed = save(funded, command);
    NodeAssert.equal(closed.company!.lockedThrough, command.through);
    NodeAssert.deepEqual(closed.postings, funded.postings);
    NodeAssert.equal(closed.audit.at(-1)?.action, "closeMonth");
    NodeAssert.match(closed.audit.at(-1)!.detail!, /Checked ledger/);
    NodeAssert.throws(() => save(funded, command), /Books changed/);
    reject(closed, command, /already locked/);
    reject(closed, record, /locked/);
    const reopened = save(closed, {
      type: "setPeriodLock",
      through: "",
      reason: "Review correction",
    });
    NodeAssert.ok(!reopened.company!.lockedThrough);
  },
);
