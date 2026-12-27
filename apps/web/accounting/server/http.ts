// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite service and its tests run directly under Node without an Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeZlib from "node:zlib";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeHttp from "node:http";
import { LocalAccess, reportSnapshot } from "./access.ts";
import { canSave } from "../members.ts";
import type { Command } from "../books.ts";
import {
  createProtectedBackup,
  restoreWorkspace,
  verificationLimit,
  verifyProtectedBackup,
} from "./protectedBackup.ts";
import { gstService } from "./gst/service.ts";
import { providerService } from "./providers.ts";
import { Problem, type Ledger } from "./ledger.ts";
import type { Workspace } from "./workspace.ts";
import type { dailyBackups } from "./backup.ts";

const dist = NodeURL.fileURLToPath(new URL("../../dist/accounting/", import.meta.url));
const types = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".bcmap": "application/octet-stream",
    ".pfb": "application/octet-stream",
    ".ttf": "font/ttf",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".ico": "image/x-icon",
  }),
);

async function readBytes(req: NodeHttp.IncomingMessage, limit: number) {
  if (Number(req.headers["content-length"]) > limit) throw new Problem("Request too large.", 413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Problem("Request too large.", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function body(req: NodeHttp.IncomingMessage, limit = 1024 * 1024) {
  if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    throw new Problem("Expected JSON.", 415);
  const bytes = await readBytes(req, limit);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new Problem("Invalid JSON.");
  }
}

type LaunchOptions = { service?: boolean; workspaceId?: string; workspaceDirectory?: string };

export function createApp(
  ledger: Ledger,
  root?: string,
  providers?: ReturnType<typeof providerService>,
  access?: LocalAccess,
  backups?: ReturnType<typeof dailyBackups>,
  options?: LaunchOptions,
) {
  return createWorkspaceApp(
    {
      read: (companyId) => ledger.read(companyId),
      readJson: (companyId, paged, member) => ledger.readJson(companyId, paged, member),
      revision: (companyId) => ledger.revision(companyId),
      execute: (command, compact, member) => ledger.execute(command, compact, member),
      async backup(path) {
        await ledger.backup(path);
      },
      protectedBackup: (passphrase) => createProtectedBackup(ledger, passphrase),
    },
    root,
    providers,
    access,
    backups,
    options,
  );
}

function createWorkspaceApp(
  ledger: Workspace,
  root = dist,
  providers = providerService(),
  access = new LocalAccess(),
  backups?: ReturnType<typeof dailyBackups>,
  { service, workspaceId, workspaceDirectory }: LaunchOptions = {},
) {
  if (service && !access.enabled) throw new Error("Service mode requires an owner passphrase.");
  const mode = service ? { service: true } : {};
  const gst = gstService(ledger, access);
  let verifying = false;
  return NodeHttp.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      const host = req.headers.host;
      const port = req.socket.localPort;
      const suffix = port === 80 ? "" : ":" + port;
      const site = req.headers["sec-fetch-site"];
      if (
        (host !== "127.0.0.1" + suffix && host !== "localhost" + suffix) ||
        (req.headers.origin !== undefined && req.headers.origin !== "http://" + host) ||
        (site &&
          site !== "same-origin" &&
          site !== "none" &&
          !(
            req.method === "GET" &&
            req.url === "/" &&
            req.headers["sec-fetch-mode"] === "navigate"
          ))
      )
        throw new Problem("Forbidden origin.", 403);
      if (!req.url?.startsWith("/") || req.url.startsWith("//")) throw new Problem("Invalid URL.");
      const url = new URL(req.url, "http://" + host);
      const cookie = req.headers.cookie;
      const member = url.pathname.startsWith("/api/") ? access.member(cookie) : undefined;
      if (url.pathname.startsWith("/api/") && url.pathname !== "/api/health") {
        const header = req.headers["x-aara"] === "1";
        if (req.method === "POST" && !header) throw new Problem("Missing application header.", 403);
        if (url.pathname === "/api/access" && req.method === "GET") {
          res.end(JSON.stringify({ ...access.status(req.headers.cookie), ...mode }));
          return;
        }
        if (url.pathname === "/api/access" && req.method === "POST") {
          const input = (await body(req)) as {
            action?: unknown;
            password?: unknown;
            username?: unknown;
            next?: unknown;
          } | null;
          const action = input?.action;
          if (member && action !== "activity" && action !== "signOut" && action !== "unlock")
            throw new Problem("Only the owner can change workspace access.", 403);
          if (action === "idle" || action === "activity") {
            res.end(
              JSON.stringify({
                ...access.updateIdle(req.headers.cookie, action, input?.next),
                ...mode,
              }),
            );
            return;
          }
          if (action !== "unlock" && !access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          if (service && action === "disable")
            throw new Problem("Service mode requires an owner passphrase.", 403);
          let session = "";
          if (action === "signOut") access.signOut(cookie);
          else if (action === "lock") access.lock();
          else if (
            action === "unlock" ||
            action === "change" ||
            action === "enable" ||
            action === "disable"
          )
            session = await access.authenticate(
              action,
              input?.password,
              input?.next,
              req.headers.cookie,
              input?.username,
            );
          else throw new Problem("Unknown access action.");
          res.setHeader(
            "Set-Cookie",
            "raven_session=" +
              session +
              "; Path=/api; HttpOnly; SameSite=Strict; Max-Age=" +
              (session ? 43200 : 0),
          );
          res.end(JSON.stringify({ enabled: access.enabled, locked: access.enabled && !session }));
          return;
        }
        const companyId = url.searchParams.get("companyId");
        if (url.pathname === "/api/assistant" && req.method === "GET") {
          if (!header || !companyId || !access.canRead(companyId, req.headers.authorization))
            throw new Problem("Assistant access is unavailable for this company.", 403);
          res.end(JSON.stringify(reportSnapshot(ledger.read(companyId))));
          return;
        }
        if (!access.allowed(cookie) || req.headers.authorization !== undefined)
          throw new Problem("Unlock Raven to continue.", 401);
        const expected = req.headers["x-raven-user"];
        if (expected !== undefined && expected !== (member?.id ?? "owner"))
          throw new Problem("Your sign-in changed. Refresh Raven before continuing.", 409);
        if (member) {
          const read =
            req.method === "GET" &&
            (url.pathname === "/api/books" ||
              url.pathname === "/api/revision" ||
              url.pathname === "/api/draft-key");
          const write = req.method === "POST" && url.pathname === "/api/command";
          if (
            (!read && !write) ||
            (companyId !== null && companyId !== member.companyId) ||
            url.searchParams.getAll("companyId").length > 1
          )
            throw new Problem("This account cannot access that resource.", 403);
        }
        if (url.pathname === "/api/draft-key") {
          if (req.method !== "GET" || !header || typeof expected !== "string")
            throw new Problem("Confirm your sign-in before recovering drafts.", 403);
          if (
            !companyId ||
            url.searchParams.getAll("companyId").length !== 1 ||
            ledger.revision(companyId) === undefined
          )
            throw new Problem("Choose an existing company.");
          res.end(JSON.stringify({ key: await access.draftKey(companyId, expected, cookie) }));
          return;
        }
        if (url.pathname === "/api/gst") {
          if (!header) throw new Problem("Missing application header.", 403);
          access.requireOwner(cookie);
          if (!companyId || url.searchParams.getAll("companyId").length !== 1)
            throw new Problem("Choose a company.");
          if (req.method !== "POST") throw new Problem("Method not allowed.", 405);
          const ctrl = new AbortController();
          res.once("close", () => ctrl.abort());
          const input = await body(req, 8192);
          const result = await gst(companyId, cookie, input, ctrl.signal);
          access.requireOwner(cookie);
          res.end(JSON.stringify(result));
          return;
        }
        if (url.pathname === "/api/members") {
          access.requireOwner(cookie);
          if (!header) throw new Problem("Missing application header.", 403);
          if (req.method === "GET") {
            res.end(JSON.stringify(access.members(cookie)));
            return;
          }
          if (req.method !== "POST") throw new Problem("Method not allowed.", 405);
          const input = (await body(req)) as { action?: unknown; companyId?: unknown } | null;
          access.requireOwner(cookie);
          if (
            input?.action !== "remove" &&
            (typeof input?.companyId !== "string" || ledger.revision(input.companyId) === undefined)
          )
            throw new Problem("Choose an existing company.");
          res.end(JSON.stringify(await access.manageMember(cookie, input)));
          return;
        }
        if (url.pathname === "/api/sessions") {
          if (!header) throw new Problem("Missing application header.", 403);
          if (req.method === "GET") {
            res.end(JSON.stringify(access.sessionsFor(req.headers.cookie)));
            return;
          }
          if (req.method === "POST") {
            const input = (await body(req)) as { id?: unknown } | null;
            res.end(JSON.stringify(access.revokeSession(req.headers.cookie, input?.id)));
            return;
          }
          throw new Problem("Method not allowed.", 405);
        }
        if (
          (url.pathname === "/api/daily-backup/protection" ||
            url.pathname === "/api/live-protection") &&
          backups &&
          req.method === "POST"
        ) {
          access.requireOwner(req.headers.cookie);
          const input = await body(req);
          await backups.configure(
            input,
            req.headers.cookie,
            url.pathname === "/api/live-protection",
          );
          access.requireOwner(req.headers.cookie);
          res.end(JSON.stringify(backups.status()));
          return;
        }
        if (
          url.pathname === "/api/daily-backup" &&
          backups &&
          header &&
          (req.method === "GET" || req.method === "POST")
        ) {
          if (req.method === "POST") await backups.run(new Date(), true);
          if (!access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          res.end(JSON.stringify(backups.status()));
          return;
        }
        if (url.pathname === "/api/revision" && req.method === "GET") {
          if (!header) throw new Problem("Missing application header.", 403);
          if (
            !companyId ||
            url.searchParams.getAll("companyId").length !== 1 ||
            !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(companyId)
          )
            throw new Problem("Choose a company.");
          const revision = ledger.revision(companyId);
          if (revision === undefined) throw new Problem("Company not found.", 404);
          const backup = member ? undefined : backups?.status();
          res.end(
            JSON.stringify({
              companyId,
              revision,
              backupFailed: backup && (backup.failed || !!backup.mirror?.failed),
            }),
          );
          return;
        }
        if (url.pathname === "/api/connections" && header && companyId) {
          if (ledger.revision(companyId) === undefined) throw new Problem("Choose a company.");
          if (req.method === "GET") {
            res.end(
              JSON.stringify({
                enabled: access.enabled,
                active: !!access.client(companyId),
                command: process.execPath,
                adapter: NodeURL.fileURLToPath(
                  new URL("../assistant/adapter.mjs", import.meta.url),
                ),
              }),
            );
            return;
          }
          if (req.method === "POST") {
            const data = (await body(req)) as { action?: unknown } | null;
            if (data?.action !== "rotate" && data?.action !== "revoke")
              throw new Problem("Unknown connection action.");
            if (!access.allowed(req.headers.cookie))
              throw new Problem("Unlock Raven to continue.", 401);
            const key = access.rotate(companyId, data.action === "revoke");
            res.end(JSON.stringify({ key }));
            return;
          }
        }
      }
      if (
        req.method === "POST" &&
        (url.pathname === "/api/verify-backup" || url.pathname === "/api/restore")
      ) {
        const restore = url.pathname === "/api/restore";
        if (restore) access.requireOwner(req.headers.cookie);
        if (restore && !workspaceDirectory)
          throw new Problem("Restore requires a local workspace.", 409);
        if (req.headers["content-type"] !== "application/octet-stream")
          throw new Problem("Expected a Raven backup.", 415);
        if (verifying) throw new Problem("Another verification is in progress.", 409);
        verifying = true;
        try {
          // A valid passphrase is at most 256 Unicode characters and never contains NUL.
          const bytes = await readBytes(req, verificationLimit + 1025);
          const end = bytes.indexOf(0);
          if (end < 1 || end > 1024) throw new Problem("Missing or invalid passphrase.");
          const passphrase = bytes.toString("utf8", 0, end);
          bytes.fill(0, 0, end);
          if (!access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          const result =
            restore && workspaceDirectory
              ? await restoreWorkspace(
                  bytes.subarray(end + 1),
                  passphrase,
                  workspaceDirectory,
                  () => access.requireOwner(req.headers.cookie),
                )
              : await verifyProtectedBackup(bytes.subarray(end + 1), passphrase);
          if (!access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          res.end(JSON.stringify(result));
        } finally {
          verifying = false;
        }
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/protected-backup") {
        const data = (await body(req)) as { passphrase?: unknown } | null;
        if (!access.allowed(req.headers.cookie))
          throw new Problem("Unlock Raven to continue.", 401);
        const backup = await ledger.protectedBackup(data?.passphrase);
        if (!access.allowed(req.headers.cookie))
          throw new Problem("Unlock Raven to continue.", 401);
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", "attachment; filename=Raven-" + Date.now() + ".raven");
        res.end(backup);
        return;
      }
      if (
        url.pathname === "/api/providers" ||
        url.pathname === "/api/chat" ||
        url.pathname === "/api/style" ||
        url.pathname === "/api/capture"
      ) {
        if (req.headers["x-aara"] !== "1") throw new Problem("Missing application header.", 403);
        if (req.method === "GET" && url.pathname === "/api/providers") {
          const list = await providers.list();
          if (!access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          res.end(JSON.stringify(list));
          return;
        }
        if (req.method === "POST" && url.pathname !== "/api/providers") {
          const ctrl = new AbortController();
          res.once("close", () => ctrl.abort());
          // Up to five 700 KiB JPEGs plus base64 and request framing.
          const input = await body(
            req,
            url.pathname === "/api/capture" ? 5 * 1024 * 1024 : undefined,
          );
          if (!access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          const generate =
            url.pathname === "/api/style"
              ? providers.style
              : url.pathname === "/api/capture"
                ? providers.capture
                : providers.ask;
          const answer = await generate(input, ctrl.signal);
          if (!access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          res.end(JSON.stringify(answer));
          return;
        }
        throw new Problem("Method not allowed.", 405);
      }
      if (req.method === "POST" && url.pathname === "/api/command") {
        if (req.headers["x-aara"] !== "1") throw new Problem("Missing application header.", 403);
        const data = (await body(req)) as { companyId?: unknown; command: Command } | null;
        if (!access.allowed(req.headers.cookie))
          throw new Problem("Unlock Raven to continue.", 401);
        if (
          member &&
          (access.member(cookie)?.id !== member.id ||
            data?.companyId !== member.companyId ||
            !canSave(member, data.command))
        )
          throw new Problem("This account cannot make that change.", 403);
        const format = req.headers["x-raven-result"];
        res.end(
          JSON.stringify(
            ledger.execute(
              data,
              format === "changes-v1" ? format : format === "voucher-v1",
              member,
            ),
          ),
        );
        return;
      }
      if (req.method !== "GET") throw new Problem("Method not allowed.", 405);
      if (url.pathname === "/api/health") {
        if (workspaceId && req.headers["x-raven-workspace"] === workspaceId)
          res.setHeader("X-Raven-Workspace", "match");
        res.end(JSON.stringify("raven-local"));
        return;
      }
      if (url.pathname === "/api/books") {
        const paged = req.headers["x-raven-result"] === "pages-v1";
        const pages = ledger.readJson(
          member?.companyId ?? url.searchParams.get("companyId"),
          paged,
          member,
        );
        if (paged) res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
        function* authorisedPages() {
          for (const page of pages) {
            if (!access.allowed(cookie) || (member && access.member(cookie)?.id !== member.id))
              throw new Problem("Unlock Raven to continue.", 401);
            yield page;
          }
        }
        res.setHeader("Vary", "Accept-Encoding, X-Raven-Result");
        const encodings = req.headers["accept-encoding"];
        // The browser consumes batches immediately on loopback. Compressing the
        // whole stream slows local loads. Keep gzip for ordinary JSON clients.
        if (
          !paged &&
          typeof encodings === "string" &&
          encodings.split(",").some((item) => item.trim().toLowerCase() === "gzip")
        ) {
          res.setHeader("Content-Encoding", "gzip");
          await NodeStreamPromises.pipeline(
            authorisedPages(),
            NodeZlib.createGzip({ level: 1 }),
            res,
          );
        } else await NodeStreamPromises.pipeline(authorisedPages(), res);
        return;
      }
      if (url.pathname === "/api/backup") {
        const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "aara-"));
        try {
          const file = NodePath.join(directory, "books.sqlite");
          await ledger.backup(file);
          if (!access.allowed(req.headers.cookie))
            throw new Problem("Unlock Raven to continue.", 401);
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("Content-Disposition", `attachment; filename="Raven-${Date.now()}.sqlite"`);
          await NodeStreamPromises.pipeline(NodeFS.createReadStream(file), res);
        } finally {
          await NodeFSP.rm(directory, { recursive: true, force: true });
        }
        return;
      }
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      const type = types.get(NodePath.extname(path));
      if (!type || (path !== "/index.html" && !/^\/assets\/[\w.-]+$/.test(path)))
        throw new Problem("Not found.", 404);
      const data = await NodeFSP.readFile(NodePath.join(root, path)).catch(() => {
        throw new Problem("File not found. Build Raven first.", 404);
      });
      res.setHeader("Content-Type", type);
      res.end(data);
    } catch (error) {
      if (res.writableEnded || res.destroyed) return;
      const problem =
        error instanceof Problem ? error : new Problem("Could not complete the operation.", 500);
      if (problem.status === 500)
        console.error(
          "Raven request failed",
          error instanceof Error ? error.name : "Unknown error",
        );
      res.statusCode = problem.status;
      res.end(JSON.stringify({ error: problem.message }));
    }
  });
}
