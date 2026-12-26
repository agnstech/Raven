// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite service and its tests run directly under Node without an Effect runtime.
import * as NodeCrypto from "node:crypto";

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import {
  defaultTemplate,
  emptyDetails,
  type Books,
  type Command,
  type DocumentInput,
} from "../books.ts";
import { Ledger, Problem } from "./ledger.ts";
import { createApp } from "./http.ts";
import { restore } from "./backup.ts";

function setup(t: NodeTest.TestContext) {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "aara-test-"));
  const path = NodePath.join(directory, "books.sqlite");
  const ledger = new Ledger(path);
  t.after(() => {
    ledger.close();
    NodeFS.rmSync(directory, { recursive: true, force: true });
  });
  return { directory, path, ledger };
}
function request(books: Books | null, command: Command) {
  return {
    companyId: books?.company?.id ?? null,
    revision: books?.revision ?? 0,
    requestId: NodeCrypto.randomUUID(),
    command,
  };
}
function create(ledger: Ledger, name = "Example") {
  const initial = ledger.execute(
    request(null, { type: "createCompany", details: { ...emptyDetails, name }, prefix: "INV" }),
  );
  return ledger.execute(
    request(initial, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Contact", role: "both" },
    }),
  );
}
const date = "2026-04-01";
function document(books: Books, kind: DocumentInput["kind"] = "sale"): DocumentInput {
  return {
    kind,
    partyId: books.parties[0]!.id,
    date,
    dueDate: date,
    reference: "",
    notes: "",
    taxMode: "local",
    placeOfSupply: "Delhi",
    shipTo: "Office",
    items: [
      { description: "Part", quantity: 2, rate: 125, taxBps: 1800, hsn: "1234", unit: "pcs" },
    ],
  };
}
function pay(id: string, amount: number, paidOn = date): Command {
  return {
    type: "pay",
    payment: { invoiceId: id, amount, date: paidOn, method: "bank", reference: "" },
  };
}
NodeTest.test(
  "contact imports commit once and a late duplicate rolls back the entire batch",
  (t) => {
    const { ledger } = setup(t);
    const initial = create(ledger);
    create(ledger, "Other company");
    const batch = request(initial, {
      type: "importParties",
      parties: [
        { ...emptyDetails, name: " Example, Co ", role: "customer", taxId: "12abcde1234f1z5" },
        { ...emptyDetails, name: "Depot", role: "supplier" },
      ],
    });
    const books = ledger.execute(batch);
    NodeAssert.deepEqual(ledger.execute(batch), books);
    NodeAssert.deepEqual(
      books.parties.slice(1).map(({ name, role, taxId }) => [name, role, taxId]),
      [
        ["Example, Co", "customer", "12ABCDE1234F1Z5"],
        ["Depot", "supplier", ""],
      ],
    );
    NodeAssert.equal(books.revision, initial.revision + 1);
    NodeAssert.deepEqual(
      books.audit.map(({ revision, action, target, detail }) => [revision, action, target, detail]),
      [
        [1, "createCompany", books.company!.id, ""],
        [2, "saveParty", initial.parties[0]!.id, ""],
        [3, "importParties", books.company!.id, "2 contacts"],
      ],
    );

    const first = { ...emptyDetails, name: "New", role: "both", taxId: "22ABCDE1234F1Z5" } as const;
    for (const duplicate of [
      { name: " depot ", taxId: "" },
      { name: "Other", taxId: "12abcde1234f1z5" },
      { name: " NEW ", taxId: "" },
      { name: "Other", taxId: "22abcde1234f1z5" },
    ]) {
      const parties = [first, { ...first, ...duplicate }];
      NodeAssert.throws(
        () => ledger.execute(request(books, { type: "importParties", parties })),
        /Duplicate contact/,
      );
      NodeAssert.deepEqual(ledger.read(null), books);
    }
  },
);

NodeTest.test(
  "profile edits preserve the inclusive period lock and only committed changes are audited",
  (t) => {
    const { ledger } = setup(t);
    let books = create(ledger);
    const issue = { type: "saveInvoice", invoice: document(books), issue: true } as const;
    books = ledger.execute(request(books, issue));
    books = ledger.execute(request(books, issue));
    const unpaid = books.invoices[0]!.id;
    const paid = books.invoices[1]!.id;
    books = ledger.execute(request(books, pay(paid, 100)));
    const payment = books.payments[0]!.id;
    books = ledger.execute(
      request(books, { type: "setPeriodLock", through: date, reason: "Close books" }),
    );
    books = ledger.execute(
      request(books, {
        type: "updateCompany",
        details: { ...emptyDetails, name: "Renamed" },
        prefix: "NEW",
      }),
    );
    NodeAssert.equal(books.company?.lockedThrough, date);
    books = ledger.execute(request(books, { ...issue, issue: false }));
    const draft = books.invoices[2]!.id;
    const blocked: Command[] = [
      issue,
      { ...issue, id: draft },
      { type: "voidInvoice", id: unpaid },
      pay(paid, 50),
      { type: "reversePayment", id: payment },
    ];
    for (const command of blocked) {
      NodeAssert.throws(() => ledger.execute(request(books, command)), /locked through 2026-04-01/);
    }
    NodeAssert.deepEqual(ledger.read(null), books);

    books = ledger.execute(request(books, pay(paid, 50, "2026-04-02")));
    const later = books.payments[1]!.id;
    books = ledger.execute(request(books, { type: "reversePayment", id: later }));
    NodeAssert.equal(books.invoices[1]!.paid, 100);
    books = ledger.execute(
      request(books, { type: "setPeriodLock", through: "", reason: "Correct sale" }),
    );
    books = ledger.execute(request(books, { ...issue, id: draft }));
    NodeAssert.equal(books.invoices[2]!.number, "NEW-00003");
    const company = books.company!.id;
    NodeAssert.deepEqual(
      books.audit.slice(4).map(({ action, target, detail }) => [action, target, detail]),
      [
        ["pay", payment, ""],
        ["setPeriodLock", company, "Unlocked → 2026-04-01 · Close books"],
        ["updateCompany", company, ""],
        ["saveInvoice", draft, ""],
        ["pay", later, ""],
        ["reversePayment", later, ""],
        ["setPeriodLock", company, "2026-04-01 → Unlocked · Correct sale"],
        ["saveInvoice", draft, ""],
      ],
    );
  },
);

NodeTest.test(
  "draft issue freezes details, preserves invoice fields and isolates numbering",
  (t) => {
    const { ledger } = setup(t);
    let a = create(ledger);
    let b = create(ledger, "Second");
    const invoice = document(a);
    const save = { type: "saveInvoice", invoice, issue: true } as const;
    NodeAssert.throws(() => ledger.execute(request(b, save)), Problem);
    a = ledger.execute(request(a, { ...save, issue: false }));
    NodeAssert.equal(a.postings.length, 0);
    const id = a.invoices[0]!.id;
    NodeAssert.equal(a.invoices[0]!.number, "");
    const template = {
      ...defaultTemplate,
      upiId: "example@bank",
      extra: "Info",
      bankDetails: "Bank",
    };
    for (const bad of [
      { upiId: "invalid" },
      { logo: "data:image/png;base64,AAAA" },
      { logo: "a".repeat(100001) },
    ]) {
      NodeAssert.throws(
        () =>
          ledger.execute(request(a, { type: "saveTemplate", template: { ...template, ...bad } })),
        Problem,
      );
    }
    a = ledger.execute(request(a, { type: "saveTemplate", template }));
    a = ledger.execute(request(a, { ...save, id }));
    a = ledger.execute(request(a, { type: "saveTemplate", template: defaultTemplate }));
    a = ledger.execute(
      request(a, {
        type: "saveParty",
        id: invoice.partyId,
        party: { ...emptyDetails, name: "Changed", role: "both" },
      }),
    );
    const issued = a.invoices[0]!;
    NodeAssert.equal(issued.total, 295);
    NodeAssert.equal(issued.party.name, "Contact");
    NodeAssert.equal(issued.company.template.upiId, "example@bank");
    NodeAssert.deepEqual(issued.items, invoice.items);
    NodeAssert.equal(issued.placeOfSupply, "Delhi");
    NodeAssert.throws(() => ledger.execute(request(a, { ...save, id })), Problem);
    NodeAssert.throws(() => ledger.execute(request(b, pay(id, 1))), Problem);
    b = ledger.execute(request(b, { ...save, invoice: document(b) }));
    NodeAssert.equal(b.invoices.length, 1);
    NodeAssert.equal(b.invoices[0]!.number, issued.number);
    a = ledger.execute(request(a, save));
    NodeAssert.notEqual(a.invoices[1]!.number, issued.number);
    NodeAssert.equal(a.invoices[0]!.id, id);
  },
);
NodeTest.test("rejects malformed money, dates, non-taxable GST and overpayment atomically", (t) => {
  const { ledger } = setup(t);
  let books = create(ledger);
  const invoice = document(books);
  const save = { type: "saveInvoice", invoice, issue: true } as const;
  for (const rate of [-1, 1.2, "1", null, Number.MAX_SAFE_INTEGER]) {
    NodeAssert.throws(
      () =>
        ledger.execute({
          ...request(books, save),
          command: { ...save, invoice: { ...invoice, items: [{ ...invoice.items[0], rate }] } },
        }),
      Problem,
    );
  }
  for (const change of [{ taxMode: "none" as const }, { date: "2026-02-30" }]) {
    NodeAssert.throws(
      () => ledger.execute(request(books, { ...save, invoice: { ...invoice, ...change } })),
      Problem,
    );
  }
  books = ledger.execute(request(books, save));
  const id = books.invoices[0]!.id;
  for (const amount of [0, -1, 1.2, 296])
    NodeAssert.throws(() => ledger.execute(request(books, pay(id, amount))), Problem);
  NodeAssert.deepEqual(ledger.read(null), books);
});
NodeTest.test("retries and competing writers cannot double-post payments", (t) => {
  const { ledger, path } = setup(t);
  let books = create(ledger);
  books = ledger.execute(
    request(books, { type: "saveInvoice", invoice: document(books), issue: true }),
  );
  const id = books.invoices[0]!.id;
  const payment = request(books, pay(id, 100));
  const second = new Ledger(path);
  try {
    books = ledger.execute(payment);
    NodeAssert.deepEqual(second.execute(payment), books);
    NodeAssert.throws(() => second.execute({ ...payment, command: pay(id, 50) }), { status: 409 });
    NodeAssert.throws(() => second.execute({ ...payment, requestId: NodeCrypto.randomUUID() }), {
      status: 409,
    });
    NodeAssert.throws(() => second.execute(request(books, { type: "voidInvoice", id })), Problem);
    books = second.execute(request(books, pay(id, 195)));
    NodeAssert.equal(ledger.execute(payment).payments.length, 2);
    NodeAssert.equal(books.invoices[0]!.paid, 295);
  } finally {
    second.close();
  }
});
NodeTest.test("purchase payment and unpaid void keep each journal group balanced", (t) => {
  const { ledger } = setup(t);
  let books = create(ledger);
  const purchase = {
    type: "saveInvoice",
    invoice: document(books, "purchase"),
    issue: true,
  } as const;
  books = ledger.execute(request(books, purchase));
  books = ledger.execute(request(books, { type: "voidInvoice", id: books.invoices[0]!.id }));
  const sums = new Map<string, number>();
  for (const p of books.postings)
    sums.set(p.account, (sums.get(p.account) ?? 0) + p.debit - p.credit);
  NodeAssert.deepEqual([...sums.values()], [0, 0, 0]);
  books = ledger.execute(request(books, purchase));
  books = ledger.execute(request(books, pay(books.invoices[1]!.id, 100)));
  NodeAssert.equal(books.postings.find((p) => p.account === "Bank")?.credit, 100);
  const groups = new Map<string, number>();
  for (const p of books.postings)
    groups.set(p.groupId, (groups.get(p.groupId) ?? 0) + p.debit - p.credit);
  NodeAssert.deepEqual([...groups.values()], [0, 0, 0, 0]);
});
NodeTest.test(
  "HTTP restricts origins, serves built HTML and downloads a recoverable multi-company backup",
  async (t) => {
    const { ledger, directory } = setup(t);
    const a = create(ledger);
    const b = create(ledger, "Second");
    NodeFS.writeFileSync(NodePath.join(directory, "index.html"), "Raven");
    const server = createApp(ledger, directory);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const address = server.address();
      NodeAssert.ok(address && typeof address !== "string");
      const base = "http://127.0.0.1:" + address.port;
      NodeAssert.equal(await (await fetch(base)).text(), "Raven");
      const url = base + "/api/command";
      const body = JSON.stringify(
        request(b, { type: "saveInvoice", invoice: document(b), issue: true }),
      );
      const init = { method: "POST", body, headers: { "content-type": "application/json" } };
      NodeAssert.equal((await fetch(url, init)).status, 403);
      const headers = { ...init.headers, "x-aara": "1" };
      NodeAssert.equal(
        (await fetch(url, { ...init, headers: { ...headers, origin: "https://example.org" } }))
          .status,
        403,
      );
      const written = (await (
        await fetch(url, { ...init, headers: { ...headers, origin: base } })
      ).json()) as Books;
      NodeAssert.equal(written.invoices.length, 1);
      const response = await fetch(base + "/api/backup");
      NodeAssert.equal(response.status, 200);
      const copy = NodePath.join(directory, "download.sqlite");
      NodeFS.writeFileSync(copy, new Uint8Array(await response.arrayBuffer()));
      const destination = NodePath.join(directory, "recovered");
      await restore(copy, destination);
      const restored = new Ledger(NodePath.join(destination, "books.sqlite"));
      try {
        NodeAssert.deepEqual(restored.read(a.company!.id), ledger.read(a.company!.id));
        NodeAssert.deepEqual(JSON.parse(JSON.stringify(restored.read(b.company!.id))), written);
      } finally {
        restored.close();
      }
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  },
);

NodeTest.test(
  "supplier references are unique per financial year and payment corrections keep the journal",
  (t) => {
    const { ledger } = setup(t);
    let books = create(ledger);
    const other = create(ledger, "Other");
    const invoice = { ...document(books, "purchase"), reference: "Vendor-42" };
    const issue = { type: "saveInvoice", issue: true, invoice } as const;
    books = ledger.execute(request(books, issue));
    NodeAssert.throws(
      () =>
        ledger.execute(
          request(books, { ...issue, invoice: { ...invoice, reference: " vendor-42 " } }),
        ),
      /already has a bill/,
    );
    books = ledger.execute(request(books, pay(books.invoices[0]!.id, 110)));
    const reverse = { type: "reversePayment", id: books.payments[0]!.id } as const;
    NodeAssert.throws(() => ledger.execute(request(other, reverse)), /not found/);
    books = ledger.execute(request(books, reverse));
    NodeAssert.equal(books.payments[0]!.reversed, true);
    NodeAssert.equal(books.invoices[0]!.paid, 0);
    NodeAssert.throws(() => ledger.execute(request(books, reverse)), /cannot be reversed/);
    const bank = books.postings.filter((p) => p.account === "Bank");
    NodeAssert.equal(bank.length, 2);
    NodeAssert.notEqual(bank[0]!.groupId, bank[1]!.groupId);
    NodeAssert.equal(bank[0]!.credit, bank[1]!.debit);
    const earlier = "2026-03-31";
    books = ledger.execute(
      request(books, { ...issue, invoice: { ...invoice, date: earlier, dueDate: earlier } }),
    );
    NodeAssert.equal(books.invoices.length, 2);
  },
);
