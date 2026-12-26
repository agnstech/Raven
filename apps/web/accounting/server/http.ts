// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite service and its tests run directly under Node without an Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeHttp from "node:http";
import { LocalAccess, reportSnapshot } from "./access.ts";
import { createProtectedBackup } from "./protectedBackup.ts";
import { providerService } from "./providers.ts";
import { Problem, type Ledger } from "./ledger.ts";

const dist = NodeURL.fileURLToPath(new URL("../../dist/accounting/", import.meta.url));
const types = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".ico": "image/x-icon",
  }),
);

async function body(req: NodeHttp.IncomingMessage) {
  if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    throw new Problem("Expected JSON.", 415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Problem("Request too large.", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    ) as unknown;
  } catch {
    throw new Problem("Invalid JSON.");
  }
}

export function createApp(
  ledger: Ledger,
  root = dist,
  providers = providerService(),
  access = new LocalAccess(),
) {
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
      if (url.pathname.startsWith("/api/") && url.pathname !== "/api/health") {
        const header = req.headers["x-aara"] === "1";
        if (req.method === "POST" && !header) throw new Problem("Missing application header.", 403);
        const owner = access.allowed(req.headers.cookie);
        if (url.pathname === "/api/access" && req.method === "GET") {
          res.end(JSON.stringify({ enabled: access.enabled, locked: !owner }));
          return;
        }
        if (url.pathname === "/api/access" && req.method === "POST") {
          const input = (await body(req)) as {
            action?: unknown;
            password?: unknown;
            next?: unknown;
          } | null;
          const action = input?.action;
          if (action !== "unlock" && !owner) throw new Problem("Unlock Raven to continue.", 401);
          let session = "";
          if (action === "lock") access.lock();
          else if (
            action === "unlock" ||
            action === "change" ||
            action === "enable" ||
            action === "disable"
          )
            session = await access.authenticate(action, input?.password, input?.next);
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
        if (!owner || req.headers.authorization !== undefined)
          throw new Problem("Unlock Raven to continue.", 401);
        if (url.pathname === "/api/connections" && header && companyId) {
          if (ledger.read(companyId).company?.id !== companyId)
            throw new Problem("Choose a company.");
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
      if (req.method === "POST" && url.pathname === "/api/protected-backup") {
        const data = (await body(req)) as { passphrase?: unknown } | null;
        const backup = await createProtectedBackup(ledger, data?.passphrase);
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", "attachment; filename=Raven-" + Date.now() + ".raven");
        res.end(backup);
        return;
      }
      if (
        url.pathname === "/api/providers" ||
        url.pathname === "/api/chat" ||
        url.pathname === "/api/style"
      ) {
        if (req.headers["x-aara"] !== "1") throw new Problem("Missing application header.", 403);
        if (req.method === "GET" && url.pathname === "/api/providers") {
          res.end(JSON.stringify(await providers.list()));
          return;
        }
        if (
          req.method === "POST" &&
          (url.pathname === "/api/chat" || url.pathname === "/api/style")
        ) {
          const ctrl = new AbortController();
          res.once("close", () => ctrl.abort());
          const input = await body(req);
          const generate = url.pathname === "/api/style" ? providers.style : providers.ask;
          res.end(JSON.stringify(await generate(input, ctrl.signal)));
          return;
        }
        throw new Problem("Method not allowed.", 405);
      }
      if (req.method === "POST" && url.pathname === "/api/command") {
        if (req.headers["x-aara"] !== "1") throw new Problem("Missing application header.", 403);
        const data = await body(req);
        if (!access.allowed(req.headers.cookie))
          throw new Problem("Unlock Raven to continue.", 401);
        res.end(JSON.stringify(ledger.execute(data)));
        return;
      }
      if (req.method !== "GET") throw new Problem("Method not allowed.", 405);
      if (url.pathname === "/api/health") {
        res.end(JSON.stringify("raven-local"));
        return;
      }
      if (url.pathname === "/api/books") {
        res.end(JSON.stringify(ledger.read(url.searchParams.get("companyId"))));
        return;
      }
      if (url.pathname === "/api/backup") {
        const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "aara-"));
        try {
          const file = NodePath.join(directory, "books.sqlite");
          await ledger.backup(file);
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
