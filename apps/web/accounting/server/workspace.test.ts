// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite tests use temporary directories under Node.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { emptyDetails } from "../books.ts";
import { LocalAccess } from "./access.ts";
import { createApp } from "./http.ts";
import { Ledger } from "./ledger.ts";
import { mergeChanges } from "../changes.ts";
import { mergeVoucher } from "../voucherResult.ts";
import { claimWorkspace } from "./workspace.ts";

async function setup(t: NodeTest.TestContext) {
  const ledger = new Ledger(":memory:");
  const access = new LocalAccess();
  const server = createApp(ledger, undefined, undefined, access);
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    access.close();
    ledger.close();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  NodeAssert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/api/revision";
  function create(name: string) {
    return ledger.execute({
      companyId: null,
      revision: 0,
      requestId: NodeCrypto.randomUUID(),
      command: {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name },
        prefix: "INV",
      },
    });
  }
  return { ledger, access, url, create };
}

const headers = { "X-Aara": "1" };

NodeTest.test("a workspace lock excludes a second process and releases after shutdown", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-guard-"));
  const moduleUrl = new URL("./workspace.ts", import.meta.url).href;
  const claimInChild = () =>
    NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { claimWorkspace } from ${JSON.stringify(moduleUrl)}; claimWorkspace(process.argv[1]).close();`,
        dir,
      ],
      { encoding: "utf8", timeout: 5000, windowsHide: true },
    );
  try {
    const first = claimWorkspace(dir);
    try {
      NodeAssert.throws(() => claimWorkspace(dir), /Cannot lock/);
      const blocked = claimInChild();
      NodeAssert.ifError(blocked.error);
      NodeAssert.equal(blocked.status, 1, blocked.stderr);
      NodeAssert.match(blocked.stderr, /Cannot lock the Raven data folder/);
    } finally {
      first.close();
    }
    const reopened = claimInChild();
    NodeAssert.ifError(reopened.error);
    NodeAssert.equal(reopened.status, 0, reopened.stderr);
  } finally {
    NodeFS.rmSync(dir, { recursive: true });
  }
});

NodeTest.test(
  "service mode requires a protected workspace and rejects passphrase removal",
  async (t) => {
    const ledger = new Ledger(":memory:");
    const access = new LocalAccess();
    const workspaceId = "a".repeat(64);
    const open = () =>
      createApp(ledger, undefined, undefined, access, undefined, { service: true, workspaceId });
    NodeAssert.throws(open, /passphrase/);
    const password = NodeCrypto.randomUUID();
    const cookie = "raven_session=" + (await access.authenticate("enable", undefined, password));
    const server = open();
    t.after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      ledger.close();
      access.close();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    NodeAssert.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port + "/api/";
    const workspaceHeader = "X-Raven-Workspace";
    for (const check of [undefined, "b".repeat(64), workspaceId]) {
      const health = await fetch(url + "health", {
        headers: check ? { [workspaceHeader]: check } : {},
      });
      NodeAssert.equal(health.status, 200);
      NodeAssert.equal(await health.json(), "raven-local");
      NodeAssert.equal(health.headers.get(workspaceHeader), check === workspaceId ? "match" : null);
    }
    NodeAssert.equal((await fetch(url + "books", { headers })).status, 401);
    NodeAssert.equal((await fetch(url + "books", { headers: { ...headers, cookie } })).status, 200);
    const status = await (await fetch(url + "access", { headers: { ...headers, cookie } })).json();
    NodeAssert.equal(status.service, true);
    const remove = await fetch(url + "access", {
      method: "POST",
      headers: { ...headers, cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "disable", password }),
    });
    NodeAssert.equal(remove.status, 403);
    NodeAssert.equal(access.enabled, true);
  },
);

NodeTest.test(
  "compact posts and reversals match a reload, retries recover and stale writes fail",
  async (t) => {
    const { ledger, url, create } = await setup(t);
    const books = create("Test");
    const companyId = books.company!.id;
    const other = create("Other");
    const send = (revision: number, command: unknown, requestId: string) =>
      fetch(new URL("/api/command", url), {
        method: "POST",
        headers: { ...headers, "X-Raven-Result": "voucher-v1", "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, revision, command, requestId }),
      });
    const post = {
      type: "postVoucher",
      voucher: {
        kind: "opening",
        date: "2024-04-01",
        reference: "TEST",
        memo: "Cash opening",
        lines: [
          { account: "Cash", debit: 105, credit: 0 },
          { account: "Opening equity", debit: 0, credit: 105 },
        ],
      },
    };
    const asJson = (id: string) => JSON.parse(JSON.stringify(ledger.read(id)));
    const posted = await (await send(books.revision, post, "post")).json();
    NodeAssert.equal(posted.kind, "voucher-v1");
    const merged = mergeVoucher(JSON.parse(JSON.stringify(books)), posted);
    NodeAssert.deepEqual(merged, asJson(companyId));
    NodeAssert.throws(() => mergeVoucher(other, posted));
    NodeAssert.throws(() => mergeVoucher(merged, posted));
    NodeAssert.equal((await send(books.revision, post, "stale")).status, 409);
    NodeAssert.equal((await send(merged.revision, post, "duplicate")).status, 400);
    const reverse = { type: "reverseVoucher", id: posted.voucher.id };
    const reversed = await (await send(merged.revision, reverse, "reverse")).json();
    NodeAssert.deepEqual(mergeVoucher(merged, reversed), asJson(companyId));
    NodeAssert.deepEqual(
      await (await send(books.revision, post, "post")).json(),
      asJson(companyId),
    );
    NodeAssert.deepEqual(ledger.read(other.company!.id), other);
  },
);

NodeTest.test(
  "revision checks expose only the requested company's committed revision",
  async (t) => {
    const { ledger, url, create } = await setup(t);
    const first = create("First");
    const second = create("Second");
    const companyId = second.company!.id;
    const updated = ledger.execute({
      companyId,
      revision: second.revision,
      requestId: NodeCrypto.randomUUID(),
      command: { type: "saveParty", party: { ...emptyDetails, name: "Contact", role: "both" } },
    });
    NodeAssert.ok(updated.revision > second.revision);
    for (const books of [updated, first]) {
      const id = books.company!.id;
      const response = await fetch(url + "?companyId=" + id, { headers });
      NodeAssert.equal(response.status, 200);
      NodeAssert.equal(response.headers.get("cache-control"), "no-store");
      NodeAssert.deepEqual(await response.json(), { companyId: id, revision: books.revision });
    }
    for (const query of [
      "",
      "?companyId=invalid",
      "?companyId=" + companyId + "&companyId=" + first.company!.id,
    ]) {
      NodeAssert.equal((await fetch(url + query, { headers })).status, 400);
    }
    const missing = await fetch(url + "?companyId=" + NodeCrypto.randomUUID(), { headers });
    NodeAssert.equal(missing.status, 404);
  },
);

NodeTest.test(
  "revision checks require the app header and reject locked or MCP access",
  async (t) => {
    const { access, url, create } = await setup(t);
    const companyId = create("Private").company!.id;
    const path = url + "?companyId=" + companyId;
    const session = await access.authenticate("enable", undefined, NodeCrypto.randomUUID());
    const cookie = "raven_session=" + session;
    const owner = { ...headers, cookie };
    const authorization = "Bearer " + access.rotate(companyId, false);
    NodeAssert.equal((await fetch(path, { headers: owner })).status, 200);
    NodeAssert.equal((await fetch(path, { method: "POST", headers: owner })).status, 405);
    NodeAssert.equal(
      (await fetch(path, { headers: { ...owner, origin: "https://example.org" } })).status,
      403,
    );
    NodeAssert.equal((await fetch(path, { headers: { cookie } })).status, 403);
    NodeAssert.equal((await fetch(path, { headers })).status, 401);
    NodeAssert.equal((await fetch(path, { headers: { ...headers, authorization } })).status, 401);
    NodeAssert.equal((await fetch(path, { headers: { ...owner, authorization } })).status, 401);
    access.lock();
    NodeAssert.equal((await fetch(path, { headers: owner })).status, 401);
  },
);

NodeTest.test("HTTP changes merge to the same books with compressed and plain reads", async (t) => {
  const { url, create } = await setup(t);
  const initial = create("Transport");
  const companyId = initial.company!.id;
  const response = await fetch(new URL("/api/command", url), {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "X-Raven-Result": "changes-v1" },
    body: JSON.stringify({
      companyId,
      revision: initial.revision,
      requestId: "expense-ledger",
      command: { type: "createAccount", name: "Courier", group: "Expenses" },
    }),
  });
  NodeAssert.equal(response.status, 200);
  const result = await response.json();
  NodeAssert.equal(result.kind, "changes-v1");
  NodeAssert.equal(result.edits.length, 1);
  const merged = mergeChanges(JSON.parse(JSON.stringify(initial)), result);
  for (const encoding of ["gzip", "identity", "gzip;q=0"]) {
    const opened = await fetch(new URL("/api/books?companyId=" + companyId, url), {
      headers: { ...headers, "Accept-Encoding": encoding },
    });
    NodeAssert.equal(opened.headers.get("content-encoding"), encoding === "gzip" ? "gzip" : null);
    NodeAssert.deepEqual(await opened.json(), merged);
  }
});
