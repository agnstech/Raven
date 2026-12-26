import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { LocalAccess } from "./access.ts";

const ownerPassword = "owner passphrase";
const create = {
  action: "create",
  username: "Staff_1",
  password: "staff passphrase",
  companyId: "first",
  role: "viewer",
};
const prefix = "raven_session=";

async function setup(t: NodeTest.TestContext) {
  const access = new LocalAccess();
  t.after(() => access.close());
  const owner = prefix + (await access.authenticate("enable", undefined, ownerPassword));
  const unlock = async (cookie?: string, password = create.password) =>
    prefix + (await access.authenticate("unlock", password, undefined, cookie, "STAFF_1"));
  return { access, owner, unlock };
}

NodeTest.test(
  "member access preserves owner response shapes and protects owner operations",
  async (t) => {
    const { access, owner, unlock } = await setup(t);
    NodeAssert.equal("member" in access.status(owner), false);
    const [member] = await access.manageMember(owner, create);
    NodeAssert.ok(member);
    NodeAssert.deepEqual(member, {
      id: member.id,
      username: "staff_1",
      role: "viewer",
      companyId: "first",
    });
    const staff = await unlock();
    NodeAssert.equal(access.allowed(staff), true);
    NodeAssert.deepEqual(access.member(staff), member);
    NodeAssert.deepEqual(access.updateIdle(staff, "activity", undefined).member, member);
    const [current, listed] = access.sessionsFor(owner);
    NodeAssert.ok(current?.current);
    NodeAssert.ok(listed && !listed.current);
    NodeAssert.deepEqual(listed.member, member);
    NodeAssert.equal(access.allowed(prefix + listed.id), false);
    NodeAssert.ok(!JSON.stringify(listed).includes(staff.slice(prefix.length)));
    for (const operation of [
      () => access.requireOwner(staff),
      () => access.members(staff),
      () => access.sessionsFor(staff),
      () => access.revokeSession(staff, "unknown"),
      () => access.updateIdle(staff, "idle", 5),
      () => access.saveBackupProtection(undefined, staff),
    ])
      NodeAssert.throws(operation, { status: 403 });
    await NodeAssert.rejects(access.manageMember(staff, create), { status: 403 });
    for (const action of ["change", "disable"] as const)
      await NodeAssert.rejects(access.authenticate(action, ownerPassword, create.password, staff), {
        status: 403,
      });
    await NodeAssert.rejects(access.authenticate("disable", ownerPassword, undefined, owner), {
      status: 409,
    });
    const replacement = await unlock(owner);
    NodeAssert.equal(access.allowed(owner), false);
    const newOwner =
      prefix + (await access.authenticate("unlock", ownerPassword, undefined, replacement));
    NodeAssert.equal(access.allowed(replacement), false);
    access.signOut(staff);
    NodeAssert.equal(access.allowed(staff), false);
    access.requireOwner(newOwner);
  },
);

NodeTest.test(
  "updates and removal revoke all affected sessions and recheck pending sign-ins",
  async (t) => {
    const { access, owner, unlock } = await setup(t);
    const [member] = await access.manageMember(owner, create);
    NodeAssert.ok(member);
    const first = await unlock();
    const second = await unlock();
    const update = { action: "update", id: member.id, role: "clerk", companyId: "second" };
    await access.manageMember(owner, update);
    for (const cookie of [first, second]) NodeAssert.equal(access.allowed(cookie), false);
    const third = await unlock();
    NodeAssert.equal(access.member(third)?.companyId, "second");
    const password = "changed password";
    await access.manageMember(owner, { ...update, password });
    NodeAssert.equal(access.allowed(third), false);
    const fourth = await unlock(undefined, password);
    const pending = unlock(undefined, password);
    NodeAssert.deepEqual(await access.manageMember(owner, { action: "remove", id: member.id }), []);
    await NodeAssert.rejects(pending, { status: 401 });
    NodeAssert.equal(access.allowed(fourth), false);
    await access.authenticate("disable", ownerPassword, undefined, owner);
    NodeAssert.equal(access.enabled, false);
  },
);

NodeTest.test("member validation, uniqueness, and owner revocation during creation", async (t) => {
  const { access, owner } = await setup(t);
  for (const invalid of [
    { username: "OwNeR" },
    { username: "ab" },
    { username: "a".repeat(41) },
    { username: "a b" },
    { role: "owner" },
    { companyId: " " },
    { password: "short" },
  ])
    await NodeAssert.rejects(access.manageMember(owner, { ...create, ...invalid }), {
      status: 400,
    });
  await access.manageMember(owner, create);
  await NodeAssert.rejects(access.manageMember(owner, { ...create, username: "staff_1" }), {
    status: 409,
  });
  const pending = access.manageMember(owner, { ...create, username: "another" });
  access.signOut(owner);
  await NodeAssert.rejects(pending, { status: 401 });
  const freshOwner = prefix + (await access.authenticate("unlock", ownerPassword, undefined));
  NodeAssert.equal(access.members(freshOwner).length, 1);
  await NodeAssert.rejects(
    access.authenticate("unlock", ownerPassword, undefined, undefined, "missing"),
    { status: 401 },
  );
});
