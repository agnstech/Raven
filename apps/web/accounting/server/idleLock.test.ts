// oxlint-disable effecttsgo/node-builtin-import -- Packaged SQLite tests run directly under Node without an Effect runtime.
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { LocalAccess } from "./access.ts";
import { createApp } from "./http.ts";
import { Ledger } from "./ledger.ts";

const minute = 60_000;
const passphrase = NodeCrypto.randomUUID();

NodeTest.test("only a signed-in owner can list sessions and end another sign-in", async (t) => {
  const start = 1_800_000_000_000;
  let now = start;
  t.mock.method(Date, "now", () => now);
  const access = new LocalAccess();
  t.after(() => access.close());
  NodeAssert.throws(() => access.sessionsFor(undefined), { status: 401 });
  NodeAssert.throws(() => access.revokeSession(undefined, "unknown"), { status: 401 });

  const prefix = "raven_session=";
  const owner = prefix + (await access.authenticate("enable", undefined, passphrase));
  now += minute;
  access.updateIdle(owner, "activity", undefined);
  const [current] = access.sessionsFor(owner);
  NodeAssert.ok(current);
  NodeAssert.deepEqual(current, {
    id: current.id,
    current: true,
    created: start,
    lastActivity: now,
    expires: start + 12 * 60 * minute,
  });
  access.updateIdle(owner, "idle", 5);
  const other = prefix + (await access.authenticate("unlock", passphrase, undefined));
  now += minute;
  const third = prefix + (await access.authenticate("unlock", passphrase, undefined));
  const [target] = access.sessionsFor(other);
  NodeAssert.ok(target?.current);
  const listed = access.sessionsFor(owner);
  NodeAssert.equal(listed.length, 3);
  NodeAssert.equal(listed.find((s) => s.id === target.id)?.current, false);
  for (const session of listed) {
    NodeAssert.equal(access.allowed(prefix + session.id), false);
  }
  for (const cookie of [owner, other, third]) {
    NodeAssert.equal(JSON.stringify(listed).includes(cookie.slice(prefix.length)), false);
  }
  NodeAssert.throws(() => access.sessionsFor(prefix + target.id), { status: 401 });
  NodeAssert.throws(() => access.revokeSession(undefined, target.id), { status: 401 });
  NodeAssert.throws(() => access.revokeSession(owner, current.id), { status: 400 });
  NodeAssert.throws(() => access.revokeSession(owner, [target.id]), { status: 400 });
  NodeAssert.throws(() => access.revokeSession(owner, other.slice(prefix.length)), { status: 404 });

  now += minute;
  access.updateIdle(owner, "activity", undefined);
  const removing = access.authenticate("disable", passphrase, undefined, other);
  now += minute;
  const remaining = access.revokeSession(owner, target.id);
  await NodeAssert.rejects(removing, { status: 401 });
  NodeAssert.equal(access.allowed(other), false);
  NodeAssert.throws(() => access.revokeSession(other, current.id), { status: 401 });
  NodeAssert.deepEqual(remaining, access.sessionsFor(owner));
  NodeAssert.equal(remaining.length, 2);
  NodeAssert.equal(access.allowed(third), true);
  NodeAssert.equal(access.status(owner).remainingMs, 4 * minute);

  now += 3 * minute;
  NodeAssert.deepEqual(access.sessionsFor(owner), [
    { ...current, lastActivity: start + 3 * minute, expires: start + 8 * minute },
  ]);
  NodeAssert.throws(() => access.revokeSession(third, current.id), { status: 401 });
  NodeAssert.throws(() => access.revokeSession(owner, target.id), { status: 404 });
  now += minute;
  NodeAssert.throws(() => access.sessionsFor(owner), { status: 401 });
});

NodeTest.test(
  "only activity extends the idle deadline, and it cannot revive an expired session",
  async (t) => {
    let now = 1_800_000_000_000;
    t.mock.method(Date, "now", () => now);
    const access = new LocalAccess();
    const ledger = new Ledger(":memory:");
    const server = createApp(ledger, undefined, undefined, access);
    t.after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      ledger.close();
      access.close();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    NodeAssert.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port + "/api/access";
    const cookie = "raven_session=" + (await access.authenticate("enable", undefined, passphrase));
    function send(action?: string, next?: unknown, session = cookie) {
      return fetch(url, {
        method: action ? "POST" : "GET",
        headers: { "X-Aara": "1", "Content-Type": "application/json", cookie: session },
        body: action ? JSON.stringify({ action, next }) : null,
      });
    }
    NodeAssert.equal((await send("idle", 5, "")).status, 401);
    NodeAssert.equal((await send("idle", "5")).status, 400);
    NodeAssert.equal((await send("idle", 1)).status, 400);
    const settings = await send("idle", 5);
    NodeAssert.equal(settings.status, 200);
    NodeAssert.equal(settings.headers.get("set-cookie"), null);
    const authorization = "Bearer " + access.rotate("company", false);
    const sessionsUrl = new URL("sessions", url);
    const other = "raven_session=" + (await access.authenticate("unlock", passphrase, undefined));
    const headers = { "X-Aara": "1", "Content-Type": "application/json", cookie };
    NodeAssert.equal((await fetch(sessionsUrl, { headers: { cookie } })).status, 403);
    NodeAssert.equal(
      (await fetch(sessionsUrl, { headers: { ...headers, authorization } })).status,
      401,
    );
    const list = await fetch(sessionsUrl, { headers });
    NodeAssert.equal(list.status, 200);
    const [current, target] = await list.json();
    NodeAssert.equal(current.current, true);
    NodeAssert.equal(target.current, false);
    const revoke = (id: string, session = cookie) =>
      fetch(sessionsUrl, {
        method: "POST",
        headers: { ...headers, cookie: session },
        body: JSON.stringify({ id }),
      });
    NodeAssert.equal((await revoke(current.id)).status, 400);
    NodeAssert.equal((await revoke(target.id, "")).status, 401);
    const revoked = await revoke(target.id);
    NodeAssert.equal(revoked.status, 200);
    NodeAssert.equal(revoked.headers.get("set-cookie"), null);
    NodeAssert.deepEqual(await revoked.json(), [current]);
    NodeAssert.equal((await send("activity", undefined, other)).status, 401);
    NodeAssert.equal((await revoke(current.id, other)).status, 401);
    NodeAssert.equal(access.canRead("company", authorization), true);
    now += 4 * minute;
    NodeAssert.equal((await (await send()).json()).remainingMs, minute);
    const touch = await send("activity");
    NodeAssert.equal(touch.headers.get("set-cookie"), null);
    NodeAssert.equal((await touch.json()).remainingMs, 5 * minute);
    now += 4 * minute;
    NodeAssert.equal(access.allowed(cookie), true);
    NodeAssert.equal((await (await send()).json()).remainingMs, minute);
    now += minute;
    NodeAssert.equal((await send("activity")).status, 401);
    NodeAssert.equal((await send("idle", 0)).status, 401);
    NodeAssert.equal((await (await send()).json()).locked, true);
    NodeAssert.equal(access.allowed(cookie), false);
    NodeAssert.equal(access.canRead("company", authorization), true);
    const again = "raven_session=" + (await access.authenticate("unlock", passphrase, undefined));
    const removing = access.authenticate("disable", passphrase, undefined, again);
    now += 5 * minute;
    await NodeAssert.rejects(removing, /Unlock Raven/);
    NodeAssert.equal(access.enabled, true);
    const unlocking = access.authenticate("unlock", passphrase, undefined);
    access.lock();
    await NodeAssert.rejects(unlocking, /Unlock Raven/);
    const owner = "raven_session=" + (await access.authenticate("unlock", passphrase, undefined));
    await access.authenticate("disable", passphrase, undefined, owner);
    NodeAssert.equal(access.canRead("company", authorization), false);
    const restored =
      "raven_session=" + (await access.authenticate("enable", undefined, passphrase));
    NodeAssert.equal(access.status(restored).idleMinutes, 0);
    NodeAssert.equal(access.allowed(owner), false);
  },
);

NodeTest.test(
  "idle policy persists across restart and relaxing it never revives other sessions",
  async (t) => {
    let now = 1_800_000_000_000;
    t.mock.method(Date, "now", () => now);
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-idle-"));
    const file = NodePath.join(directory, "access.sqlite");
    let access = new LocalAccess(file);
    t.after(() => {
      access.close();
      NodeFS.rmSync(directory, { recursive: true });
    });
    const owner = "raven_session=" + (await access.authenticate("enable", undefined, passphrase));
    access.updateIdle(owner, "idle", 5);
    access.close();
    access = new LocalAccess(file);
    NodeAssert.equal(access.allowed(owner), false);
    const first = "raven_session=" + (await access.authenticate("unlock", passphrase, undefined));
    NodeAssert.equal(access.status(first).idleMinutes, 5);
    now += 3 * minute;
    const second = "raven_session=" + (await access.authenticate("unlock", passphrase, undefined));
    now += 3 * minute;
    access.updateIdle(second, "idle", 0);
    NodeAssert.equal(access.allowed(first), false);
    NodeAssert.equal(access.allowed(second), true);
    now += (12 * 60 - 4) * minute;
    NodeAssert.equal(access.updateIdle(second, "idle", 5).remainingMs, minute);
    NodeAssert.equal(access.status(second).canExtend, false);
    now += minute;
    NodeAssert.equal(access.allowed(second), false);
  },
);
