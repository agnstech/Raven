import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails } from "../books.ts";
import { LocalAccess } from "./access.ts";
import { createApp } from "./http.ts";
import { Ledger } from "./ledger.ts";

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
      command: { type: "createCompany", details: { ...emptyDetails, name }, prefix: "INV" },
    });
  }
  return { ledger, access, url, create };
}

const headers = { "X-Aara": "1" };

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
