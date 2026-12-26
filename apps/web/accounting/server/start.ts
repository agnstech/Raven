// oxlint-disable effecttsgo/node-builtin-import -- Standalone SQLite service and its tests run directly under Node without an Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { backupBeforeUpgrade, dailyBackups } from "./backup.ts";
import { LocalAccess } from "./access.ts";
import { createApp } from "./http.ts";
import { Ledger } from "./ledger.ts";

const port = Number(process.env.RAVEN_PORT ?? process.env.AARA_PORT ?? 43771);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Raven port");
// oxlint-disable-next-line t3code/no-global-process-runtime -- The standalone Node launcher selects the user data directory before opening SQLite.
const platform = NodeOS.platform();
const appData =
  platform === "win32"
    ? process.env.LOCALAPPDATA || NodePath.join(NodeOS.homedir(), "AppData", "Local")
    : platform === "darwin"
      ? NodePath.join(NodeOS.homedir(), "Library", "Application Support")
      : process.env.XDG_DATA_HOME || NodePath.join(NodeOS.homedir(), ".local", "share");
const url = "http://127.0.0.1:" + port;
const launch = process.argv.includes("--open") && platform === "win32";
function openBrowser() {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "SystemDrive",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "LOCALAPPDATA",
    "APPDATA",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  NodeChildProcess.execFile(
    NodePath.join(env.SystemRoot || "C:\\Windows", "explorer.exe"),
    [url],
    { windowsHide: true, env },
    () => {},
  );
}
// Check the port before opening (and potentially upgrading) an existing database.
const running = await fetch(url + "/api/health", {
  redirect: "error",
  signal: AbortSignal.timeout(3000),
})
  .then(async (r) => r.ok && (await r.text()) === '"raven-local"')
  .catch((error) => {
    if (error?.cause?.code === "ECONNREFUSED") return undefined;
    throw new Error("Cannot check the Raven server at " + url + ". Check the port and retry.");
  });
if (running !== undefined) {
  if (!running) throw new Error("Another application is using " + url + ".");
  if (launch) {
    const current = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(3000) });
    const installed = NodeFS.readFileSync(
      new URL("../../dist/accounting/index.html", import.meta.url),
      "utf8",
    );
    if (current.ok && (await current.text()) === installed) {
      openBrowser();
      process.exit(0);
    }
  }
  console.error(
    "Raven is already running at " +
      url +
      ".\n" +
      "To switch builds, save your work and close your Raven tabs. Press Ctrl+C in the original Raven console, then start this copy again.",
  );
  process.exit(1);
}
const directory =
  process.env.RAVEN_DATA_DIR || process.env.AARA_DATA_DIR || NodePath.join(appData, "Aara");
NodeFS.mkdirSync(directory, { recursive: true, mode: 0o700 });
await backupBeforeUpgrade(directory);
const ledger = new Ledger(NodePath.join(directory, "books.sqlite"));
const backups = dailyBackups(directory, ledger);
await backups.run();
const access = new LocalAccess(NodePath.join(directory, "access.sqlite"));
const server = createApp(ledger, undefined, undefined, access, backups);
server.once("close", () => access.close());
server.listen(port, "127.0.0.1", () => {
  console.log("Raven running at " + url + "\nKeep this window open. Press Ctrl+C to stop Raven.");
  if (launch) openBrowser();
});
server.once("close", () => void backups.stop().finally(() => ledger.close()));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
