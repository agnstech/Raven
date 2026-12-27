import { windowsProtection } from "./windowsProtection.ts";
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import { emptyDetails, type Books } from "../books.ts";
import type { Member } from "../members.ts";
import type { WorkspaceSession } from "../ownerSessions.ts";
import { LocalAccess } from "./access.ts";
import { createApp } from "./http.ts";
import { Ledger } from "./ledger.ts";

NodeTest.test("service enforces staff permissions through the HTTP API", async (t) => {
  const ledger = new Ledger(":memory:");
  const access = new LocalAccess();
  const owner =
    "raven_session=" + (await access.authenticate("enable", undefined, "owner test only"));
  const server = createApp(ledger, undefined, undefined, access, undefined, { service: true });
  t.after(() => {
    server.close();
    server.closeAllConnections();
    access.close();
    ledger.close();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  NodeAssert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  async function api(cookie: string, path: string, status: number, data?: unknown, user?: string) {
    const response = await fetch(base + path, {
      headers: {
        cookie,
        "X-Aara": "1",
        "Content-Type": "application/json",
        ...(user && { "X-Raven-User": user }),
      },
      ...(data !== undefined && { method: "POST", body: JSON.stringify(data) }),
    });
    NodeAssert.equal(response.status, status, path);
    return response;
  }
  function company(name: string) {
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
  const foreign = company("Private shop").company!.id;
  const assigned = company("Assigned shop");
  const companyId = assigned.company!.id;
  const party = {
    type: "saveParty",
    party: { ...emptyDetails, name: "Customer", role: "customer" },
  };
  function write(command: unknown, revision = assigned.revision) {
    return { companyId, revision, requestId: NodeCrypto.randomUUID(), command };
  }
  const account = {
    action: "create",
    role: "accountant",
    username: "helper",
    password: "staff test only",
    companyId,
  };
  const created = await api(owner, "members", 200, account);
  const [member] = (await created.json()) as Member[];
  NodeAssert.ok(member);
  NodeAssert.equal("password" in member, false);
  async function login() {
    const res = await api("", "access", 200, {
      action: "unlock",
      username: account.username,
      password: account.password,
    });
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    NodeAssert.ok(cookie);
    return cookie;
  }
  const first = await login();
  const sessions = (await (await api(owner, "sessions", 200)).json()) as WorkspaceSession[];
  const target = sessions.find((session) => session.member?.id === member.id);
  NodeAssert.ok(target);
  const staff = await login();
  const draftPath = "draft-key?companyId=" + companyId;
  await api("", draftPath, 401, undefined, "owner");
  await api(staff, draftPath, 403);
  await api(staff, draftPath, 409, undefined, "owner");
  await api(staff, "draft-key?companyId=" + foreign, 403, undefined, member.id);
  if (windowsProtection.supported) {
    async function key(cookie: string, user: string, path = draftPath) {
      const response = await api(cookie, path, 200, undefined, user);
      NodeAssert.equal(response.headers.get("cache-control"), "no-store");
      const data = await response.json();
      NodeAssert.match(data.key, /^[a-f0-9]{64}$/);
      return data.key as string;
    }
    const [a, b] = await Promise.all([key(first, member.id), key(staff, member.id)]);
    NodeAssert.equal(a, b);
    const master = await key(owner, "owner");
    NodeAssert.notEqual(master, a);
    NodeAssert.notEqual(master, await key(owner, "owner", "draft-key?companyId=" + foreign));
  }
  const gstPath = "gst?companyId=" + companyId;
  for (const action of ["status", "connect", "disconnect", "lookup", "ewayStatus", "generate"])
    await api(staff, gstPath, 403, { action });
  await api("", gstPath, 401, { action: "status" });
  const config = await (await api(owner, gstPath, 200, { action: "status" })).json();
  NodeAssert.deepEqual(Object.keys(config).sort(), ["provider", "sandbox", "supported"]);
  await api(owner, gstPath, 403, { action: "lookup", gstin: "29ACGPI2251K1ZJ" });
  await api(staff, "sessions", 403, { id: target.id });
  await api(owner, "sessions", 200, { id: target.id });
  await api(owner, "sessions", 404, { id: target.id });
  await api(first, "books", 401);
  const books = await (await api(staff, "books", 200, undefined, member.id)).text();
  NodeAssert.ok(!books.includes(foreign) && !books.includes("Private shop"));
  NodeAssert.equal(JSON.parse(books).company.id, companyId);
  await api(owner, "books", 409, undefined, member.id);
  await api(staff, "books", 409, undefined, "owner");
  await api(staff, "revision?companyId=" + companyId, 200);
  for (const path of [
    "revision?companyId=" + foreign,
    "books?companyId=" + foreign,
    "books?companyId=" + companyId + "&companyId=" + foreign,
    "members",
    "sessions",
    "connections",
    "providers",
    "backup",
    "daily-backup",
  ]) {
    await api(staff, path, 403);
  }
  for (const path of [
    "members",
    "sessions",
    "protected-backup",
    "restore",
    "verify-backup",
    "chat",
    "connections",
  ]) {
    await api(staff, path, 403, {});
  }
  for (const action of ["lock", "idle", "disable", "change"])
    await api(staff, "access", 403, { action });
  await api(staff, "command", 403, { ...write(party), companyId: foreign });
  for (const type of [
    "createCompany",
    "createAccount",
    "setPeriodLock",
    "closeYear",
    "setAccountArchived",
  ]) {
    await api(staff, "command", 403, write({ type }));
  }
  await api(staff, "command", 403, write({ type: "postVoucher", voucher: { kind: "opening" } }));
  const saved = (await (await api(staff, "command", 200, write(party))).json()) as Books;
  NodeAssert.equal(saved.companies.length, 1);
  NodeAssert.match(saved.audit.at(-1)!.detail, /helper/);
  await api(staff, "command", 409, write(party));
  const change = { action: "update", id: member.id, companyId };
  await api(owner, "members", 200, { ...change, role: "clerk" });
  await api(staff, "books", 401);
  const clerk = await login();
  const draft = {
    type: "saveInvoice",
    issue: false,
    invoice: {
      kind: "sale",
      partyId: saved.parties[0]!.id,
      date: "2025-04-01",
      dueDate: "2025-04-01",
      reference: "",
      notes: "",
      taxMode: "none",
      items: [{ description: "Test item", quantity: 1, rate: 125, taxBps: 0 }],
    },
  };
  await api(clerk, "command", 403, write({ ...draft, issue: true }, saved.revision));
  await api(clerk, "command", 403, write(party, saved.revision));
  const result = (await (
    await api(clerk, "command", 200, write(draft, saved.revision))
  ).json()) as Books;
  NodeAssert.equal(result.invoices.length, 1);
  await api(owner, "members", 200, { ...change, role: "viewer" });
  await api(clerk, "books", 401);
  const viewer = await login();
  await api(viewer, "command", 403, write(draft, result.revision));
  const other = await login();
  await api(viewer, "access", 200, { action: "signOut" });
  await api(viewer, "books", 401);
  await api(other, "books", 200);
  await api(owner, "members", 200, { action: "remove", id: member.id });
  await api(other, "books", 401);
  await api(owner, "books", 200);
});
