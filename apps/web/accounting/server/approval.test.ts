import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeCrypto from "node:crypto";
import { emptyDetails, type Command, type Books } from "../books.ts";
import type { Member } from "../members.ts";
import { Ledger } from "./ledger.ts";

for (const kind of ["sale", "purchase"] as const)
  NodeTest.test(kind + " approval follows the exact staff draft revision", (t) => {
    const ledger = new Ledger(":memory:");
    t.after(() => ledger.close());
    let books = ledger.execute({
      companyId: null,
      revision: 0,
      requestId: NodeCrypto.randomUUID(),
      command: {
        type: "createCompany",
        prefix: "INV",
        details: { ...emptyDetails, name: "Test shop", taxId: "29ACGPI2251K1ZJ" },
      },
    });
    const companyId = books.company!.id;
    const accountant: Member = { id: "a", username: "Test", role: "accountant", companyId };
    const clerk: Member = { ...accountant, id: "c", role: "clerk" };
    function run(command: Command, member?: Member) {
      books = ledger.execute(
        { companyId, revision: books.revision, requestId: NodeCrypto.randomUUID(), command },
        false,
        member,
      ) as Books;
    }
    run({
      type: "saveParty",
      party: {
        ...emptyDetails,
        name: "Test contact",
        role: "both",
        salesTerms: { discountBps: 100, prices: [] },
      },
    });
    const invoice = {
      kind,
      partyId: books.parties[0]!.id,
      date: "2025-01-05",
      dueDate: "2025-01-05",
      reference: "",
      notes: "",
      items: [{ quantity: 1, rate: 100, description: "Item", taxBps: 0 }],
    };
    const issue = { type: "saveInvoice", invoice, issue: true } as const;
    const policy = { type: "setIssueApproval", enabled: true } as const;
    NodeAssert.throws(() => run(policy, accountant), { status: 403 });
    run(policy);
    NodeAssert.throws(() => run(issue, accountant), { status: 403 });
    NodeAssert.throws(() => run(issue, clerk), { status: 403 });
    run({ ...issue, issue: false }, clerk);
    const id = books.invoices[0]!.id;
    const approve = { type: "approveAndIssue", id, draftRevision: books.revision } as const;
    NodeAssert.equal(books.invoices[0]!.party.salesTerms, undefined);
    NodeAssert.equal(books.invoices[0]!.approval?.revision, books.revision);
    NodeAssert.match(books.audit.at(-1)!.detail!, /Staff actor/);
    NodeAssert.throws(() => run(approve, accountant), { status: 403 });
    NodeAssert.throws(() => run({ ...issue, id }, accountant), { status: 403 });
    const edit = { ...issue, id, issue: false, invoice: { ...invoice, notes: "Updated" } };
    run(edit, accountant);
    NodeAssert.throws(() => run(approve), { status: 409 });
    const updated = { ...approve, draftRevision: books.revision };
    const back = {
      type: "returnDraft",
      id,
      draftRevision: books.revision,
      reason: "Check date",
    } as const;
    NodeAssert.throws(() => run({ ...back, reason: " " }));
    run(back);
    NodeAssert.match(books.audit.at(-1)!.detail!, /Check date/);
    NodeAssert.throws(() => run(updated), { status: 409 });
    run(edit, clerk);
    const latest = { ...approve, draftRevision: books.revision };
    run(latest);
    NodeAssert.equal(books.invoices[0]!.status, "issued");
    NodeAssert.equal(books.invoices[0]!.notes, "Updated");
    NodeAssert.equal(books.invoices[0]!.approval, undefined);
    NodeAssert.match(books.audit.at(-1)!.detail!, /Owner approved/);
    NodeAssert.throws(() => run(latest), { status: 409 });
    run({ ...policy, enabled: false });
    NodeAssert.throws(() => run(issue, clerk), { status: 403 });
    run(issue, accountant);
    NodeAssert.equal(books.invoices.length, 2);
  });
