import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { readBookPages } from "../bookPages.ts";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { mergeChanges } from "../changes.ts";
import type { Member } from "../members.ts";
import { mergeVoucher } from "../voucherResult.ts";
import { Ledger } from "./ledger.ts";

function request(books: Books | null, command: Command) {
  return {
    companyId: books?.company?.id ?? null,
    revision: books?.revision ?? 0,
    requestId: NodeCrypto.randomUUID(),
    command,
  };
}

function createCompany(name: string): Command {
  return {
    type: "createCompany",
    details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
    prefix: "INV",
  };
}

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const foreign = ledger.execute(request(null, createCompany("Other shop")));
  const assigned = ledger.execute(request(null, createCompany("Assigned shop")));
  const member: Member = {
    id: "account-1",
    username: "bookkeeper",
    role: "accountant",
    companyId: assigned.company!.id,
  };
  return { ledger, foreign, assigned, member };
}

function assignedBooks(books: Books) {
  return { ...books, companies: books.companies.filter(({ id }) => id === books.company?.id) };
}

const date = "2024-04-01";
const party = { ...emptyDetails, name: "Assigned customer", role: "customer" } as const;
const expense: Command = {
  type: "postVoucher",
  voucher: {
    kind: "expense",
    date,
    memo: "Stationery",
    reference: "",
    lines: [
      { account: "Expenses", debit: 125, credit: 0 },
      { account: "Cash", debit: 0, credit: 125 },
    ],
  },
};

NodeTest.test("member reads scope both stream headers and every document batch", async (t) => {
  const { ledger, foreign, assigned, member } = setup(t);
  const saveInvoice = (books: Books, reference: string): Command => ({
    type: "saveInvoice",
    issue: false,
    invoice: {
      kind: "sale",
      partyId: books.parties[0]!.id,
      date,
      dueDate: date,
      reference,
      notes: "",
      taxMode: "none",
      items: [{ description: "Stock", quantity: 1, rate: 125, taxBps: 0 }],
    },
  });
  let current = ledger.execute(request(assigned, { type: "saveParty", party }));
  let other = ledger.execute(
    request(foreign, { type: "saveParty", party: { ...party, name: "Other customer" } }),
  );
  for (let index = 0; index < 33; index++) {
    current = ledger.execute(request(current, saveInvoice(current, "assigned-" + index)));
    other = ledger.execute(request(other, saveInvoice(other, "other-" + index)));
  }
  const expected = JSON.parse(JSON.stringify(assignedBooks(current))) as Books;
  const json = [...ledger.readJson(member.companyId, false, member)].join("");
  const pages = [...ledger.readJson(member.companyId, true, member)];
  NodeAssert.equal(pages.filter((line) => line.includes(',"invoices",[')).length, 2);
  NodeAssert.deepEqual(JSON.parse(json), expected);
  NodeAssert.deepEqual(await readBookPages(new Response(pages.join(""))), expected);
  for (const paged of [false, true]) {
    NodeAssert.throws(() => ledger.readJson(null, paged, member), { status: 403 });
    NodeAssert.throws(() => ledger.readJson(other.company!.id, paged, member), { status: 403 });
  }
  NodeAssert.equal(ledger.read(null).company?.id, foreign.company!.id);
  NodeAssert.equal(JSON.parse([...ledger.readJson(null)].join("")).companies.length, 2);
});

NodeTest.test(
  "staff writes and retries stay company scoped and preserve the original actor",
  (t) => {
    const { ledger, foreign, assigned, member } = setup(t);
    const actor = 'Staff actor {"username":"bookkeeper","role":"accountant","id":"account-1"}';
    const ownerCommand = request(foreign, { type: "saveParty", party });
    const ownerBooks = ledger.execute(ownerCommand);
    NodeAssert.equal(ownerBooks.audit.at(-1)?.detail, "");
    const inputWithSpoofedActor = {
      ...request(assigned, { type: "importParties", parties: [party] }),
      member: { id: "fake-id", username: "fake-owner", role: "viewer" },
    };
    const changes = ledger.execute(inputWithSpoofedActor, "changes-v1", member);
    NodeAssert.ok("kind" in changes && changes.kind === "changes-v1");
    NodeAssert.equal(changes.event.detail, actor + " · 1 contacts");
    const imported = mergeChanges(assignedBooks(assigned), changes);
    NodeAssert.deepEqual(imported, assignedBooks(ledger.read(member.companyId)));

    const voucherRequest = request(imported, expense);
    const voucher = ledger.execute(voucherRequest, true, member);
    NodeAssert.ok("kind" in voucher && voucher.kind === "voucher-v1");
    NodeAssert.equal(voucher.event.detail, actor);
    const voucherBooks = mergeVoucher(imported, voucher);
    const reverseRequest = request(voucherBooks, {
      type: "reverseVoucher",
      id: voucher.voucher.id,
    });
    const full = ledger.execute(reverseRequest, false, member);
    NodeAssert.ok("company" in full);
    NodeAssert.deepEqual(full, assignedBooks(ledger.read(member.companyId)));
    NodeAssert.equal(full.vouchers[0]?.reversed, true);
    for (const compact of [false, true, "changes-v1"] as const) {
      for (const input of [inputWithSpoofedActor, voucherRequest, reverseRequest])
        NodeAssert.deepEqual(ledger.execute(input, compact, member), full);
      NodeAssert.throws(
        () =>
          ledger.execute(inputWithSpoofedActor, compact, {
            ...member,
            username: "renamed",
            role: "clerk",
          }),
        { status: 403 },
      );
      NodeAssert.throws(() => ledger.execute(inputWithSpoofedActor, compact), { status: 409 });
      NodeAssert.throws(
        () => ledger.execute(inputWithSpoofedActor, compact, { ...member, id: "account-2" }),
        { status: 409 },
      );
      NodeAssert.throws(() => ledger.execute(ownerCommand, compact, member), { status: 403 });
      NodeAssert.throws(
        () => ledger.execute({ ...ownerCommand, companyId: member.companyId }, compact, member),
        { status: 409 },
      );
      NodeAssert.throws(
        () => ledger.execute(request(null, createCompany("Denied shop")), compact, member),
        { status: 403 },
      );
    }
    NodeAssert.deepEqual(ledger.execute(ownerCommand), ownerBooks);
  },
);

NodeTest.test("the ledger rejects unauthorized writes even without HTTP", (t) => {
  const { ledger, assigned, member } = setup(t);
  for (const role of ["viewer", "clerk"] as const) {
    NodeAssert.throws(
      () => ledger.execute(request(assigned, expense), false, { ...member, role }),
      { status: 403 },
    );
  }
  NodeAssert.deepEqual(ledger.read(member.companyId), assigned);
});

NodeTest.test("staff cannot reverse a stored opening voucher", (t) => {
  const { ledger, foreign, assigned, member } = setup(t);
  const opening = ledger.execute(
    request(assigned, {
      type: "postVoucher",
      voucher: {
        kind: "opening",
        date,
        memo: "Starting cash",
        reference: "",
        lines: [
          { account: "Cash", debit: 125, credit: 0 },
          { account: "Opening equity", debit: 0, credit: 125 },
        ],
      },
    }),
  );
  const reverse = request(opening, { type: "reverseVoucher", id: opening.vouchers[0]!.id });
  NodeAssert.throws(() => ledger.execute(reverse, "changes-v1", member), { status: 403 });
  NodeAssert.throws(
    () =>
      ledger.execute(request(foreign, reverse.command), true, {
        ...member,
        companyId: foreign.company!.id,
      }),
    { status: 404 },
  );
  NodeAssert.deepEqual(ledger.read(member.companyId), opening);
  NodeAssert.equal(ledger.execute(reverse).vouchers[0]?.reversed, true);
});
