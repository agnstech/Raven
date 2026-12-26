// oxlint-disable effecttsgo/node-builtin-import -- Runs as a dependency-free Node service in the Windows package.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeCrypto from "node:crypto";
import {
  instruction,
  draftInstruction,
  type Provider,
  type Model,
  type ChatRequest,
} from "../chat.ts";
import { Problem } from "./ledger.ts";

interface Connection {
  provider: Provider;
  home?: string;
  binary?: string;
}
const ollama = "http://127.0.0.1:11434/api";
const claude = "https://api.anthropic.com/v1";
const user = NodeOS.homedir();
const resolveHome = (v: string) =>
  v.startsWith("~/") || v.startsWith("~\\") ? NodePath.join(user, v.slice(2)) : v;
const isFile = async (path: string) =>
  NodeFSP.stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
async function executable() {
  const file = NodePath.delimiter === ";" ? "codex.exe" : "codex";
  for (const folder of (process.env.PATH ?? "").split(NodePath.delimiter)) {
    if (!NodePath.isAbsolute(folder)) continue;
    const path = NodePath.join(folder, file);
    if (await isFile(path)) return path;
  }
}
type Instance = {
  driver?: string;
  enabled?: boolean;
  displayName?: string;
  config?: { homePath?: string; shadowHomePath?: string };
};
export async function codexAccounts(
  settings: string,
  defaultHome: string,
  binary?: string,
): Promise<Connection[]> {
  const entries = new Map<string, string>();
  try {
    const data = JSON.parse(await NodeFSP.readFile(settings, "utf8")) as {
      providerInstances: Record<string, Instance>;
    };
    for (const config of Object.values(data.providerInstances)) {
      if (config.driver !== "codex" || config.enabled === false) continue;
      const path = resolveHome(
        config.config?.shadowHomePath || config.config?.homePath || defaultHome,
      );
      if (!NodePath.isAbsolute(path)) continue;
      const label = (config.displayName || "Default")
        .replace(/^(.{1,3}).*(@.*)$/, "$1…$2")
        .slice(0, 52);
      entries.set(NodePath.normalize(path), label);
    }
  } catch {
    /* A standalone installation does not need T3 settings. */
  }
  if (!entries.size) entries.set(defaultHome, "Default");
  const accounts: Connection[] = [];
  if (binary)
    for (const [home, label] of entries) {
      if (!(await isFile(NodePath.join(home, "auth.json")))) continue;
      const models: Model[] = [];
      try {
        const cache = JSON.parse(
          await NodeFSP.readFile(NodePath.join(home, "models_cache.json"), "utf8"),
        );
        for (const m of cache.models) {
          if (
            m.visibility !== "list" ||
            typeof m.slug !== "string" ||
            !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(m.slug)
          )
            continue;
          const efforts: string[] = (m.supported_reasoning_levels ?? [])
            .map((v: { effort: string }) => v.effort)
            .filter((e: string) => ["low", "medium", "high", "xhigh"].includes(e));
          models.push({ id: m.slug, name: String(m.display_name || m.slug), efforts });
        }
      } catch {
        /* Let the signed-in CLI choose its default without a model cache. */
      }
      if (!models.length) models.push({ id: "default", name: "Codex default" });
      const id = "codex-" + NodeCrypto.createHash("sha256").update(home).digest("hex").slice(0, 20);
      accounts.push({
        home,
        binary,
        provider: {
          kind: "codex",
          id,
          name: "Codex",
          account: label + " · " + (accounts.length + 1),
          models,
        },
      });
    }
  if (!accounts.length)
    accounts.push({
      provider: {
        kind: "codex",
        id: "codex",
        name: "Codex",
        models: [],
        setup: "Install Codex CLI, run codex login, then refresh.",
      },
    });
  return accounts;
}
function claudeHeaders() {
  return { "x-api-key": process.env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" };
}
async function discover(kind: "ollama" | "claude"): Promise<Connection> {
  const cloud = kind === "claude";
  const provider: Provider = { id: kind, kind, name: cloud ? "Claude" : "Ollama", models: [] };
  try {
    if (cloud && !process.env.ANTHROPIC_API_KEY) throw new Error();
    const res = await fetch(cloud ? claude + "/models" : ollama + "/tags", {
      redirect: "error",
      headers: cloud ? claudeHeaders() : {},
      signal: AbortSignal.timeout(cloud ? 6000 : 1500),
    });
    if (!res.ok) throw new Error();
    const result = await res.json();
    for (const m of cloud ? result.data : result.models) {
      const id = cloud ? m.id : m.name;
      if (
        typeof id === "string" &&
        id.length <= 160 &&
        (cloud || (!m.remote_host && !/cloud/i.test(id)))
      )
        provider.models.push({ id, name: String(m.display_name || id) });
    }
    if (!provider.models.length) throw new Error();
  } catch {
    provider.setup = cloud
      ? "Set ANTHROPIC_API_KEY in the Raven server environment and restart. Check key access if already set."
      : "Start Ollama on this PC and install a local model, then refresh.";
  }
  return { provider };
}

export function codexArgs(model: string, effort: string) {
  return [
    "exec",
    "--ephemeral",
    "--ignore-user-config",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--web-search",
    "disabled",
    "--no-read-memories",
    "--no-subagents",
    ...["shell_tool", "shell_snapshot", "apps", "browser_use", "hooks"].flatMap((name) => [
      "--disable",
      name,
    ]),
    "--json",
    ...(model === "default" ? [] : ["--model", model]),
    ...(effort ? ["--effort", effort] : []),
    "-",
  ];
}
export function codexAnswer(stdout: string) {
  let text = "";
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (
      event.type === "item.completed" &&
      event.item?.type === "agent_message" &&
      typeof event.item.text === "string"
    )
      text = event.item.text;
  }
  return text;
}
async function runCodex(
  connection: Connection,
  request: ChatRequest,
  input: string,
  signal: AbortSignal,
) {
  if (!connection.binary || !connection.home) throw new Problem("Codex unavailable.");
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "aara-chat-"));
  try {
    const env: Record<string, string> = { CODEX_HOME: connection.home };
    for (const key of [
      "PATH",
      "PATHEXT",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA",
      "SystemRoot",
      "TEMP",
      "TMP",
      "ProgramFiles",
      "ProgramData",
      "LANG",
      "ComSpec",
    ]) {
      const v = process.env[key];
      if (v) env[key] = v;
    }
    const output = await new Promise<string>((resolve, reject) => {
      const proc = NodeChildProcess.execFile(
        connection.binary!,
        codexArgs(request.model, request.effort),
        { env, cwd: directory, windowsHide: true, signal, maxBuffer: 2_000_000, encoding: "utf8" },
        (error, stdout) => (error ? reject(new Error("Codex failed")) : resolve(stdout)),
      );
      proc.stdin?.on("error", () => {});
      proc.stdin?.end(input);
    });
    return codexAnswer(output);
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
async function generate(connection: Connection, request: ChatRequest, signal: AbortSignal) {
  const system = request.draft ? draftInstruction : instruction;
  if (connection.provider.kind === "codex")
    return runCodex(connection, request, system + "\n\n" + request.prompt, signal);
  const cloud = connection.provider.kind === "claude";
  const message = { role: "user", content: request.prompt };
  const res = await fetch(cloud ? claude + "/messages" : ollama + "/chat", {
    method: "POST",
    redirect: "error",
    signal,
    headers: { "Content-Type": "application/json", ...(cloud ? claudeHeaders() : {}) },
    body: JSON.stringify({
      model: request.model,
      ...(cloud
        ? { system, max_tokens: 1500, messages: [message] }
        : { stream: false, messages: [{ role: "system", content: system }, message] }),
    }),
  });
  if (!res.ok) throw new Error();
  const data = await res.json();
  return cloud
    ? data.content
        .filter((p: { type: string }) => p.type === "text")
        .map((p: { text: string }) => p.text)
        .join("\n")
    : data.message?.content;
}
async function catalog() {
  const binary = await executable();
  const [accounts, local, cloud] = await Promise.all([
    codexAccounts(
      NodePath.join(
        process.env.T3CODE_HOME || NodePath.join(user, ".t3"),
        "userdata",
        "settings.json",
      ),
      process.env.CODEX_HOME || NodePath.join(user, ".codex"),
      binary,
    ),
    discover("ollama"),
    discover("claude"),
  ]);
  return [...accounts, local, cloud];
}
export function providerService(discoverAll = catalog, run = generate) {
  let known: Connection[] = [];
  let pending: Promise<Connection[]> | undefined;
  let active = 0;
  async function list() {
    pending ??= discoverAll().finally(() => {
      pending = undefined;
    });
    known = await pending;
    return known.map((x) => x.provider);
  }
  async function ask(value: unknown, cancel: AbortSignal) {
    if (!value || typeof value !== "object") throw new Problem("Invalid message.");
    const request = value as ChatRequest;
    if (!known.length) await list();
    const connection = known.find((c) => c.provider.id === request.provider);
    const model = connection?.provider.models.find((m) => m.id === request.model);
    if (
      !connection ||
      !model ||
      typeof request.prompt !== "string" ||
      !request.prompt.trim() ||
      request.prompt.length > 32000 ||
      typeof request.draft !== "boolean" ||
      (request.effort !== "" && !model.efforts?.includes(request.effort))
    )
      throw new Problem("Check the provider, model, effort and message length.");
    if (active >= 3) throw new Problem("Three requests are running. Wait or stop one.", 429);
    active++;
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(120000)]);
    try {
      const output = await run(connection, request, signal);
      if (typeof output !== "string" || !output.trim()) throw new Error();
      return { text: output.trim().slice(0, 16000) };
    } catch {
      throw new Problem(
        signal.aborted
          ? "Request stopped or timed out."
          : connection.provider.name +
              " could not respond. Check sign-in, model access and quota, then retry.",
        502,
      );
    } finally {
      active--;
    }
  }
  return { list, ask };
}
