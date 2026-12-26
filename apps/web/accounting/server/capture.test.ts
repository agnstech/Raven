import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails } from "../books.ts";
import { captureAmounts, captureDraft } from "../purchaseCapture.ts";
import { captureAnswer, captureInstruction } from "./capture.ts";
import { Ledger } from "./ledger.ts";
import { providerService } from "./providers.ts";

const request = {
  provider: "vision",
  model: "test",
  approved: true,
  image: {
    mime: "image/png",
    base64:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  },
};
const line = { description: "Materials", quantity: "2", rate: "1000.25", tax: "18" };
const bill = {
  supplier: "Untrusted text",
  date: "2025-04-01",
  dueDate: "2025-04-02",
  reference: "  PO-100 ",
  items: [line, { description: "Freight", quantity: "1", rate: "1", tax: "0" }],
  total: "2361.59",
};
NodeTest.test(
  "only approved images reach the selected vision model, without book or chat context",
  async () => {
    let calls = 0;
    const service = providerService(
      async () => [
        {
          provider: {
            id: "vision",
            kind: "codex",
            name: "Fake",
            models: [{ id: "test", name: "Test" }],
          },
        },
      ],
      async (_connection, payload) => {
        calls++;
        NodeAssert.deepEqual(payload, {
          system: captureInstruction,
          model: "test",
          effort: "",
          prompt: "Transcribe this invoice.",
          image: request.image,
        });
        return JSON.stringify(bill);
      },
    );
    const signal = new AbortController().signal;
    for (const change of [
      { approved: false },
      { approved: "true" },
      { image: { ...request.image, mime: "image/jpeg" } },
      { image: { ...request.image, filename: "private" } },
      { model: "other" },
      { history: ["private"] },
      { preferences: "" },
    ])
      await NodeAssert.rejects(service.capture({ ...request, ...change }, signal));
    NodeAssert.equal(calls, 0);
    NodeAssert.deepEqual(await service.capture(request, signal), { ...bill, reference: "PO-100" });
    NodeAssert.equal(calls, 1);
  },
);

NodeTest.test("capture rejects truncated invoices even when the final JSON is valid", async (t) => {
  t.mock.property(process, "env", { ANTHROPIC_API_KEY: "test-only" });
  const signal = new AbortController().signal;
  let truncated = true;
  const text = JSON.stringify({ ...bill, items: Array.from({ length: 50 }, () => ({ ...line })) });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/show")) return Response.json({ capabilities: ["vision"] });
    calls.push(body.system ?? body.messages[0].content);
    if (url.endsWith("/messages")) {
      NodeAssert.ok(body.max_tokens >= 4096);
      return Response.json({
        stop_reason: truncated ? "max_tokens" : "end_turn",
        content: [{ type: "text", text }],
      });
    }
    return Response.json({
      done_reason: truncated ? "length" : "stop",
      message: { content: text },
    });
  });
  for (const kind of ["claude", "ollama"] as const) {
    const service = providerService(async () => [
      { provider: { id: "vision", kind, name: "Fake", models: [{ id: "test", name: "Test" }] } },
    ]);
    truncated = true;
    await NodeAssert.rejects(service.capture(request, signal), /stopped before finishing/);
    truncated = false;
    NodeAssert.equal((await service.capture(request, signal)).items.length, 50);
  }
  NodeAssert.deepEqual(calls, Array(4).fill(captureInstruction));
});

NodeTest.test(
  "capture rejects extra commands, invalid formats and oversized responses without reflecting raw output",
  () => {
    const invalid = [
      "private provider output",
      JSON.stringify({ ...bill, issue: true }),
      JSON.stringify({ ...bill, date: "2025-02-29" }),
      JSON.stringify({ ...bill, total: "1e3" }),
      JSON.stringify({ ...bill, items: [{ ...line, itemId: "stock" }] }),
      JSON.stringify({ ...bill, items: [{ ...line, quantity: 2 }] }),
      JSON.stringify({ ...bill, items: Array.from({ length: 51 }, () => ({ ...line })) }),
      JSON.stringify(bill) + " ".repeat(64000),
    ];
    for (const raw of invalid)
      NodeAssert.throws(() => captureAnswer(raw), {
        status: 502,
        message: /^Couldn’t read a complete INR invoice/,
      });
    NodeAssert.equal(captureAnswer(JSON.stringify({ ...bill, dueDate: "" })).dueDate, "");
  },
);
NodeTest.test(
  "review checks supplier, exact tax and total, and duplicates before saving an unposted purchase",
  (t) => {
    const ledger = new Ledger(":memory:");
    t.after(() => ledger.close());
    const start = ledger.execute({
      companyId: null,
      revision: 0,
      requestId: NodeCrypto.randomUUID(),
      command: { type: "createCompany", details: { ...emptyDetails, name: "Test" }, prefix: "INV" },
    });
    const companyId = start.company!.id;
    const books = ledger.execute({
      companyId,
      revision: start.revision,
      requestId: NodeCrypto.randomUUID(),
      command: {
        type: "saveParty",
        party: { ...emptyDetails, name: "Actual supplier", role: "supplier" },
      },
    });
    const id = books.parties[0]!.id;
    NodeAssert.equal(captureAmounts(bill.items, "2361.58").difference, 1);
    NodeAssert.equal(captureAmounts(bill.items, "2361.60").difference, -1);
    NodeAssert.equal(captureAmounts(bill.items, "2361.").difference, undefined);
    NodeAssert.equal(captureAmounts(bill.items, bill.total).difference, 0);
    NodeAssert.throws(() => captureDraft(books, bill, "other", "local"), /supplier/);
    NodeAssert.throws(() => captureDraft(books, bill, id, "none"), /GST/);
    for (const invalid of [
      { dueDate: "" },
      { dueDate: "2025-03-31" },
      { reference: " " },
      { total: "2361.58" },
      { total: "" },
      { items: [{ ...line, quantity: "1.5" }] },
      { items: [{ ...line, rate: "" }] },
      { items: [{ ...line, rate: "9007199254740999" }] },
    ])
      NodeAssert.throws(() => captureDraft(books, { ...bill, ...invalid }, id, "local"));
    const invoice = captureDraft(books, bill, id, "local");
    const next = ledger.execute({
      companyId,
      revision: books.revision,
      requestId: NodeCrypto.randomUUID(),
      command: { type: "saveInvoice", issue: false, invoice },
    });
    const draft = next.invoices[0]!;
    NodeAssert.equal(draft.status, "draft");
    NodeAssert.equal(draft.kind, "purchase");
    NodeAssert.equal(draft.party.name, "Actual supplier");
    NodeAssert.equal(draft.total, 236159);
    NodeAssert.equal(draft.tax, 36009);
    NodeAssert.equal(next.postings.length, 0);
    NodeAssert.throws(
      () => captureDraft(next, { ...bill, reference: "po-100" }, id, "local"),
      /already exists/,
    );
    NodeAssert.doesNotThrow(() => captureDraft(next, { ...bill, date: "2025-03-31" }, id, "local"));
  },
);
