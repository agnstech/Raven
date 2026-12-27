// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite and HTTP tests run directly under Node.
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { emptyDetails } from "../books.ts";
import { LocalAccess } from "./access.ts";
import { dailyBackups } from "./backup.ts";
import { createApp } from "./http.ts";
import { Ledger } from "./ledger.ts";
import { decryptBackup } from "./protectedBackup.ts";
import { windowsProtection } from "./windowsProtection.ts";

const daily = "/api/daily-backup";
const protection = daily + "/protection";
const headers = { "X-Aara": "1" };

type BackupStatus = {
  supported: boolean;
  generation: string | null;
  failed: boolean;
  verified?: { name: string; modified: number; bytes: number };
  unreadable?: string;
};

function post(body: unknown, requestHeaders: Record<string, string> = headers): RequestInit {
  return {
    method: "POST",
    headers: { ...requestHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function setup(t: NodeTest.TestContext) {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-daily-http-"));
  const booksFile = NodePath.join(directory, "books.sqlite");
  const accessFile = NodePath.join(directory, "access.sqlite");
  const ledger = new Ledger(booksFile);
  const access = new LocalAccess(accessFile);
  const backups = dailyBackups(directory, ledger, access);
  const server = createApp(ledger, undefined, undefined, access, backups);
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await backups.stop();
    access.close();
    ledger.close();
    NodeFS.rmSync(directory, { recursive: true, force: true });
  });

  const books = ledger.execute({
    companyId: null,
    revision: 0,
    requestId: NodeCrypto.randomUUID(),
    command: {
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Daily backup test" },
      prefix: "INV",
    },
  });
  const companyId = books.company?.id;
  NodeAssert.ok(companyId);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  NodeAssert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const password = `Owner ${NodeCrypto.randomUUID()}`;
  const passphrase = `Backup ${NodeCrypto.randomUUID()}`;
  const secretForms = [password, passphrase].flatMap((secret) => [
    secret,
    Buffer.from(secret).toString("base64"),
  ]);

  async function request(path: string, expected: number, init: RequestInit) {
    const response = await fetch(base + path, init);
    const body = await response.text();
    for (const secret of secretForms) {
      NodeAssert.ok(!body.includes(secret), `${path} exposed a passphrase in its response`);
      for (const value of response.headers.values()) {
        NodeAssert.ok(!value.includes(secret), `${path} exposed a passphrase in its headers`);
      }
    }
    NodeAssert.equal(response.status, expected, `${init.method ?? "GET"} ${path}`);
    return { headers: response.headers, body: JSON.parse(body) as unknown };
  }

  async function signIn() {
    const response = await request("/api/access", 200, post({ action: "enable", next: password }));
    const cookie = response.headers.get("set-cookie")?.split(";", 1)[0] ?? "";
    NodeAssert.ok(cookie?.startsWith("raven_session=") && cookie.length > "raven_session=".length);
    return { ...headers, cookie };
  }

  function assertNoDatabaseSecrets(...snapshots: string[]) {
    for (const file of [booksFile, accessFile, ...snapshots]) {
      for (const suffix of ["", "-wal", "-journal"]) {
        const path = file + suffix;
        if (!NodeFS.existsSync(path)) continue;
        const data = NodeFS.readFileSync(path);
        for (const secret of secretForms) {
          NodeAssert.ok(!data.includes(secret), `${NodePath.basename(path)} stored a passphrase`);
          NodeAssert.ok(
            !data.includes(Buffer.from(secret, "utf16le")),
            `${NodePath.basename(path)} stored a UTF-16 passphrase`,
          );
        }
      }
    }
  }

  return {
    directory,
    books,
    companyId,
    password,
    passphrase,
    request,
    signIn,
    assertNoDatabaseSecrets,
  };
}

NodeTest.test(
  "daily backup protection requires a signed-in owner and a current request",
  async (t) => {
    const { request, signIn, companyId, passphrase, assertNoDatabaseSecrets } = await setup(t);
    const initial = (await request(daily, 200, { headers })).body as BackupStatus;
    NodeAssert.equal(initial.supported, windowsProtection.supported);
    NodeAssert.equal(initial.generation, null);
    NodeAssert.equal(initial.failed, false);
    const enable = {
      action: "enable",
      generation: initial.generation,
      passphrase,
      confirmation: passphrase,
    };
    await request(protection, 401, post(enable));

    const owner = await signIn();
    await request(protection, 403, post(enable, { cookie: owner.cookie }));
    const connection = (
      await request(
        `/api/connections?companyId=${companyId}`,
        200,
        post({ action: "rotate" }, owner),
      )
    ).body as { key: string };
    const authorization = `Bearer ${connection.key}`;
    const mcp = { ...headers, authorization };
    await request(`/api/assistant?companyId=${companyId}`, 200, { headers: mcp });
    await request(protection, 401, post(enable, mcp));
    await request(protection, 401, post(enable, { ...owner, authorization }));

    await request(protection, 400, { ...post(null, owner), body: "{" });
    await request(protection, 400, post({ ...enable, action: "other" }, owner));
    await request(protection, 400, post({ ...enable, generation: undefined }, owner));
    await request(protection, 400, post({ ...enable, generation: 42 }, owner));
    await request(protection, 400, post({ ...enable, confirmation: "mismatch" }, owner));
    const staleGeneration = NodeCrypto.randomBytes(16).toString("hex");
    await request(protection, 409, post({ ...enable, generation: staleGeneration }, owner));

    const checked = (await request(daily, 200, { method: "POST", headers: owner }))
      .body as BackupStatus;
    NodeAssert.equal(checked.supported, initial.supported);
    NodeAssert.equal(checked.generation, null);
    NodeAssert.equal(checked.failed, false);
    NodeAssert.match(checked.verified?.name ?? "", /\.sqlite$/);
    NodeAssert.deepEqual((await request(daily, 200, { headers: owner })).body, checked);

    await request("/api/access", 200, post({ action: "lock" }, owner));
    await request(protection, 401, post(enable, owner));
    assertNoDatabaseSecrets();
  },
);

NodeTest.test(
  "Windows enables a recoverable encrypted daily backup and lets the owner return to plain backups",
  { skip: !windowsProtection.supported && "Windows DPAPI is required" },
  async (t) => {
    const {
      directory,
      books,
      companyId,
      password,
      passphrase,
      request,
      signIn,
      assertNoDatabaseSecrets,
    } = await setup(t);
    const owner = await signIn();
    const initial = (await request(daily, 200, { headers: owner })).body as BackupStatus;
    NodeAssert.equal(initial.supported, true);
    NodeAssert.equal(initial.generation, null);
    const enable = {
      action: "enable",
      generation: initial.generation,
      passphrase,
      confirmation: passphrase,
    };
    await request(protection, 400, post({ ...enable, confirmation: "mismatched" }, owner));
    const enabled = (await request(protection, 200, post(enable, owner))).body as BackupStatus;
    NodeAssert.equal(enabled.supported, true);
    NodeAssert.ok(typeof enabled.generation === "string" && enabled.generation.length > 0);
    NodeAssert.equal(enabled.failed, false);
    NodeAssert.ok(enabled.verified);
    NodeAssert.match(enabled.verified.name, /\.raven$/);
    const folder = NodePath.join(directory, "backups");
    NodeAssert.deepEqual(NodeFS.readdirSync(folder), [enabled.verified.name]);

    const encryptedFile = NodePath.join(folder, enabled.verified.name);
    const encrypted = NodeFS.readFileSync(encryptedFile);
    const recoveredFile = NodePath.join(directory, "recovered.sqlite");
    NodeFS.writeFileSync(recoveredFile, await decryptBackup(encrypted, passphrase));
    const recovered = new Ledger(recoveredFile);
    try {
      NodeAssert.deepEqual(recovered.read(companyId), books);
    } finally {
      recovered.close();
    }

    NodeAssert.deepEqual((await request(daily, 200, { headers: owner })).body, enabled);
    await request(
      protection,
      409,
      post({ action: "disable", generation: initial.generation }, owner),
    );
    await request("/api/access", 409, post({ action: "disable", password }, owner));
    NodeAssert.deepEqual((await request(daily, 200, { headers: owner })).body, enabled);
    assertNoDatabaseSecrets(recoveredFile);

    const disabled = (
      await request(
        protection,
        200,
        post({ action: "disable", generation: enabled.generation }, owner),
      )
    ).body as BackupStatus;
    NodeAssert.equal(disabled.supported, true);
    NodeAssert.equal(disabled.generation, null);
    NodeAssert.equal(disabled.failed, false);
    const plain = (await request(daily, 200, { method: "POST", headers: owner }))
      .body as BackupStatus;
    NodeAssert.equal(plain.generation, null);
    NodeAssert.equal(plain.failed, false);
    NodeAssert.ok(plain.verified);
    NodeAssert.match(plain.verified.name, /\.sqlite$/);
    const plainFile = NodePath.join(folder, plain.verified.name);
    NodeAssert.equal(NodeFS.readFileSync(plainFile).toString("ascii", 0, 16), "SQLite format 3\0");
    NodeAssert.deepEqual(NodeFS.readFileSync(encryptedFile), encrypted);
    assertNoDatabaseSecrets(plainFile);

    const accessOff = await request(
      "/api/access",
      200,
      post({ action: "disable", password }, owner),
    );
    NodeAssert.deepEqual(accessOff.body, { enabled: false, locked: false });
  },
);
