import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails, today, type Books, type Command, type DocumentInput } from "../books.ts";
import { mergeChanges } from "../changes.ts";
import { Ledger, Problem } from "./ledger.ts";

const invoiceDate = "2025-04-01";
const irnNumber = "ab12".repeat(16);
const ewayNumber = "012345678901";
const longerEwayNumber = "00123456789012";
const delivery = { address1: "45 MG Road", location: "Bengaluru", pin: "560001", state: "29" };

function wire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function request(books: Books | null, command: unknown) {
  return {
    companyId: books?.company?.id ?? null,
    revision: books?.revision ?? 0,
    requestId: NodeCrypto.randomUUID(),
    command,
  };
}

function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const save = (books: Books | null, command: Command) => ledger.execute(request(books, command));
  function company(name = "Shop") {
    const books = save(null, {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
      prefix: "INV",
    });
    return save(books, {
      type: "saveParty",
      party: { ...emptyDetails, name: "Trader", role: "both" },
    });
  }
  function document(books: Books, kind: DocumentInput["kind"] = "sale", issue = true) {
    return save(books, {
      type: "saveInvoice",
      issue,
      invoice: {
        partyId: books.parties[0]!.id,
        date: invoiceDate,
        dueDate: invoiceDate,
        kind,
        notes: "",
        reference: "",
        items: [{ description: "Part", quantity: 2, rate: 125, taxBps: 1800 }],
      },
    });
  }
  function rejects(books: Books, command: unknown) {
    NodeAssert.throws(
      () => ledger.execute(request(books, command)),
      Problem,
      JSON.stringify(command),
    );
    NodeAssert.deepEqual(ledger.read(books.company!.id), books);
  }
  return { company, document, ledger, rejects, save };
}

function irn(invoiceId: string, number = irnNumber) {
  return { type: "recordPortal", invoiceId, kind: "irn", number, date: invoiceDate } as const;
}

function eway(invoiceId: string, number = ewayNumber) {
  return { type: "recordPortal", invoiceId, kind: "eway", number, date: invoiceDate } as const;
}

function retire(id: string, inactive: "cancelled" | "mistake", reason: string) {
  return { type: "retirePortal", id, inactive, reason } as const;
}

NodeTest.test(
  "an issued sale keeps its snapshot and postings when portal references are recorded",
  (t) => {
    const { company, document, save } = setup(t);
    const original = document(company());
    const invoiceId = original.invoices[0]!.id;
    const ack = "012345678901234";
    const vehicle = "DL01AB12345678901234";
    const irnDate = today();
    const first = save(original, { ...irn(invoiceId), date: irnDate, ack });
    const second = save(first, { ...eway(invoiceId), validThrough: invoiceDate, vehicle });
    const third = save(second, eway(invoiceId, longerEwayNumber));

    NodeAssert.deepEqual(
      third.portalRecords?.map(({ invoiceId, kind, number, date }) => ({
        invoiceId,
        kind,
        number,
        date,
      })),
      [
        { invoiceId, kind: "irn", number: irnNumber, date: irnDate },
        { invoiceId, kind: "eway", number: ewayNumber, date: invoiceDate },
        { invoiceId, kind: "eway", number: longerEwayNumber, date: invoiceDate },
      ],
    );
    NodeAssert.equal(third.portalRecords?.[0]?.ack, ack);
    NodeAssert.equal(third.portalRecords?.[1]?.validThrough, invoiceDate);
    NodeAssert.equal(third.portalRecords?.[1]?.vehicle, vehicle);
    NodeAssert.deepEqual(third, {
      ...original,
      revision: original.revision + 3,
      audit: third.audit,
      portalRecords: third.portalRecords,
    });
  },
);

NodeTest.test("draft, purchase and void documents reject portal references atomically", (t) => {
  const { company, document, rejects, save } = setup(t);
  const draft = document(company(), "sale", false);
  const purchase = document(draft, "purchase");
  const sale = document(purchase);
  const voided = save(sale, { type: "voidInvoice", id: sale.invoices[2]!.id });

  for (const invoice of voided.invoices) {
    rejects(voided, eway(invoice.id));
  }
});

NodeTest.test("malformed portal numbers, dates and optional fields leave books intact", (t) => {
  const { company, document, rejects } = setup(t);
  const books = document(company());
  const invoiceId = books.invoices[0]!.id;

  for (const command of [
    irn(invoiceId, irnNumber.slice(1)),
    irn(invoiceId, "g" + irnNumber.slice(1)),
    { ...irn(invoiceId), ack: "12345678901234" },
    { ...irn(invoiceId), ack: "12345678901234x" },
    eway(invoiceId, "1234567890"),
    eway(invoiceId, "12345678901"),
    eway(invoiceId, "1234567890123"),
    eway(invoiceId, "12345678901x"),
    { ...eway(invoiceId), number: 12345678901234 },
    { ...eway(invoiceId), date: "2025-03-31" },
    { ...eway(invoiceId), date: "2025-04-31" },
    { ...eway(invoiceId), date: "9999-01-01" },
    { ...eway(invoiceId), validThrough: "2025-03-31" },
    { ...eway(invoiceId), validThrough: "2025-04-31" },
    { ...eway(invoiceId), vehicle: "X".repeat(21) },
    { ...irn(invoiceId), movement: { shipTo: delivery } },
    { ...eway(invoiceId), movement: null },
    { ...eway(invoiceId), movement: { shipToOnIrn: true } },
    { ...eway(invoiceId), movement: { dispatchFrom: delivery } },
    { ...eway(invoiceId), movement: { shipTo: { ...delivery, state: "99" } } },
  ]) {
    rejects(books, command);
  }
});

NodeTest.test(
  "the register keeps only validated shipment fields and leaves manual bills alone",
  (t) => {
    const { company, document, ledger, rejects, save } = setup(t);
    const books = document(company());
    const id = books.invoices[0]!.id;
    const transport = {
      mode: "2",
      distance: 128,
      transporterId: "29ACGPI2251K1ZJ",
      transporterName: "Rail Carrier",
      documentNo: "RR/42",
      documentDate: invoiceDate,
    } as const;
    rejects(books, { ...irn(id), transport });
    rejects(books, { ...eway(id), transport, vehicle: "KA01AB1234" });
    rejects(books, { ...eway(id), transport: { ...transport, distance: 4001 } });
    rejects(books, { ...eway(id), transport: { ...transport, documentNo: "" } });
    const submitted = { ...transport, password: "secret", extra: true };
    const saved = save(books, { ...eway(id), transport: submitted });
    const manual = save(saved, { ...eway(id, longerEwayNumber), vehicle: "KA01AB1234" });
    const records = ledger.read(manual.company!.id).portalRecords!;
    NodeAssert.deepEqual(
      records.find((entry) => entry.number === ewayNumber)?.transport,
      transport,
    );
    NodeAssert.equal(
      records.find((entry) => entry.number === longerEwayNumber)?.transport,
      undefined,
    );
  },
);

NodeTest.test("active references block void and retirement preserves duplicate history", (t) => {
  const { company, document, rejects, save } = setup(t);
  const original = document(document(company()));
  const [firstInvoice, secondInvoice] = original.invoices;
  const invoiceId = firstInvoice!.id;
  const otherId = secondInvoice!.id;
  const voidInvoice = { type: "voidInvoice", id: invoiceId } as const;
  const alternateIrn = irn(invoiceId, "cd34".repeat(16));

  const registered = save(original, irn(invoiceId));
  const irnId = registered.portalRecords![0]!.id;
  rejects(registered, alternateIrn);
  rejects(registered, irn(otherId));
  rejects(registered, irn(otherId, irnNumber.toUpperCase()));
  rejects(registered, voidInvoice);

  const dispatched = save(registered, eway(invoiceId));
  const ewayId = dispatched.portalRecords![1]!.id;
  rejects(dispatched, eway(otherId));
  rejects(dispatched, retire(irnId, "cancelled", "  "));
  const cancelled = save(dispatched, retire(irnId, "cancelled", "Cancelled on portal"));
  NodeAssert.deepEqual(cancelled.portalRecords![0], {
    ...dispatched.portalRecords![0],
    inactive: "cancelled",
    reason: "Cancelled on portal",
  });
  rejects(cancelled, retire(irnId, "mistake", "Try to reuse cancelled number"));
  rejects(cancelled, irn(otherId));
  rejects(cancelled, voidInvoice);

  const mistaken = save(cancelled, retire(ewayId, "mistake", "Wrong vehicle"));
  NodeAssert.deepEqual(mistaken.portalRecords![1], {
    ...cancelled.portalRecords![1],
    inactive: "mistake",
    reason: "Wrong vehicle",
  });
  const corrected = save(mistaken, { ...eway(invoiceId), vehicle: "DL01AB1234" });
  const correctedRecord = corrected.portalRecords![2]!;
  NodeAssert.notEqual(correctedRecord.id, ewayId);
  NodeAssert.equal(correctedRecord.number, ewayNumber);
  NodeAssert.deepEqual(corrected.portalRecords!.slice(0, 2), mistaken.portalRecords);
  rejects(corrected, voidInvoice);

  const retired = save(corrected, retire(correctedRecord.id, "cancelled", "Dispatch stopped"));
  rejects(retired, eway(otherId));
  const replaced = save(retired, alternateIrn);
  rejects(replaced, voidInvoice);
  const cleared = save(
    replaced,
    retire(replaced.portalRecords!.at(-1)!.id, "mistake", "Wrong invoice"),
  );
  const voided = save(cleared, voidInvoice);
  NodeAssert.equal(voided.invoices[0]!.status, "void");
  NodeAssert.deepEqual(voided.portalRecords, cleared.portalRecords);
});

NodeTest.test("portal numbers and references are scoped to each company", (t) => {
  const { company, document, ledger, rejects, save } = setup(t);
  const first = document(company("First shop"));
  const second = document(company("Second shop"));
  const firstId = first.company!.id;
  const secondId = second.company!.id;
  const firstInvoiceId = first.invoices[0]!.id;
  const secondInvoiceId = second.invoices[0]!.id;

  const recorded = save(ledger.read(firstId), irn(firstInvoiceId));
  const record = recorded.portalRecords![0]!;
  NodeAssert.deepEqual(ledger.read(secondId), second);
  rejects(second, irn(firstInvoiceId));
  const other = save(second, irn(secondInvoiceId));
  NodeAssert.deepEqual(
    other.portalRecords?.map((entry) => entry.invoiceId),
    [secondInvoiceId],
  );
  rejects(other, retire(record.id, "mistake", "Wrong company"));
  NodeAssert.deepEqual(ledger.read(firstId), recorded);
});

NodeTest.test("portal edits merge and retry inside a locked accounting period", (t) => {
  const { company, document, ledger, save } = setup(t);
  const sale = document(company());
  const locked = wire(
    save(sale, {
      type: "setPeriodLock",
      through: invoiceDate,
      reason: "Close books",
    }),
  );
  const companyId = locked.company!.id;
  const movement = {
    dispatchFrom: { ...delivery, name: "Warehouse", address1: "18 MG Road" },
    shipTo: delivery,
  };
  const recordRequest = request(locked, {
    ...eway(sale.invoices[0]!.id),
    movement: { ...movement, password: "omitted", shipTo: { ...delivery, note: "omitted" } },
  });
  const recorded = wire(ledger.execute(recordRequest, "changes-v1"));
  NodeAssert.ok("kind" in recorded && recorded.kind === "changes-v1");
  const withReference = mergeChanges(locked, recorded);
  NodeAssert.deepEqual(withReference, wire(ledger.read(companyId)));
  NodeAssert.deepEqual(wire(ledger.execute(recordRequest, "changes-v1")), withReference);

  const reference = withReference.portalRecords![0]!;
  NodeAssert.deepEqual(reference.movement, movement);
  const { id } = reference;
  NodeAssert.deepEqual(recorded.edits, [{ collection: "portalRecords", id, value: reference }]);
  const reason = "Incorrect dispatch reference";
  const retireRequest = request(withReference, retire(id, "mistake", reason));
  const retired = wire(ledger.execute(retireRequest, "changes-v1"));
  NodeAssert.ok("kind" in retired && retired.kind === "changes-v1");
  NodeAssert.deepEqual(retired.edits, [
    { collection: "portalRecords", id, value: { ...reference, inactive: "mistake", reason } },
  ]);
  const merged = mergeChanges(withReference, retired);
  NodeAssert.deepEqual(merged, wire(ledger.read(companyId)));
  NodeAssert.deepEqual(JSON.parse([...ledger.readJson(companyId)].join("")), merged);
  NodeAssert.deepEqual(wire(ledger.execute(recordRequest, "changes-v1")), merged);
  NodeAssert.deepEqual(wire(ledger.execute(retireRequest, "changes-v1")), merged);
  NodeAssert.deepEqual(wire(ledger.read(companyId)), merged);
  NodeAssert.deepEqual(
    merged.audit.slice(locked.audit.length).map(({ action, target }) => [action, target]),
    [
      ["recordPortal", id],
      ["retirePortal", id],
    ],
  );
  NodeAssert.deepEqual(merged, {
    ...locked,
    revision: locked.revision + 2,
    audit: merged.audit,
    portalRecords: merged.portalRecords,
  });
});
