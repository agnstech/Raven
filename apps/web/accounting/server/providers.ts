// oxlint-disable effecttsgo/node-builtin-import -- Runs as a dependency-free Node service in the Windows package.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeCrypto from "node:crypto";
import { draftInstruction, type Provider, type Model, type ChatRequest } from "../chat.ts";
import { agentInstruction, agentAnswer } from "../agent.ts";
import { ravenInstruction } from "../ravenGuide.ts";
import { Problem } from "./ledger.ts";
import { captureAnswer, captureInstruction, captureRequest, imageInstruction } from "./capture.ts";
import { styleAnswer, styleInstruction, styleRequest, type StyleImage } from "./style.ts";

interface Connection {
  provider: Provider;
  home?: string;
  binary?: string;
  compatible?: { endpoint: string; key: string };
}
interface Generation {
  model: string;
  effort: string;
  system: string;
  prompt: string;
  images?: StyleImage[];
}
const incompleteCapture = () =>
  new Problem(
    "The model stopped before finishing the bill. Try another model or enter it manually.",
    502,
  );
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
export function compatibleConnection(): Connection {
  const provider: Provider = {
    id: "compatible",
    kind: "compatible",
    name: "OpenAI-compatible",
    models: [],
  };
  const unavailable = (setup: string) => ({ provider: { ...provider, setup } });
  const base = process.env.RAVEN_AI_BASE_URL?.trim();
  const key = process.env.RAVEN_AI_API_KEY?.trim();
  const models = process.env.RAVEN_AI_MODELS?.trim();
  if (!base || !key || !models)
    return unavailable(
      "Set RAVEN_AI_BASE_URL, RAVEN_AI_API_KEY and RAVEN_AI_MODELS on the Raven server, then restart.",
    );
  const url = URL.parse(base);
  if (
    !url ||
    !/^https?:\/\/[^/]/i.test(base) ||
    /[\\?#\s]/.test(base) ||
    url.username ||
    url.password ||
    (url.protocol === "http:" &&
      url.hostname !== "localhost" &&
      url.hostname !== "[::1]" &&
      !/^127\.\d+\.\d+\.\d+$/.test(url.hostname))
  )
    return unavailable(
      "Use an HTTPS base URL without credentials, query or fragment. HTTP is allowed only on loopback.",
    );
  if (/\/chat\/completions\/*$/i.test(url.pathname))
    return unavailable("Remove /chat/completions from RAVEN_AI_BASE_URL and restart Raven.");
  if (!/^[!-~]+$/.test(key))
    return unavailable("Check RAVEN_AI_API_KEY for spaces or line breaks, then restart Raven.");
  const ids = [...new Set(models.split(",").map((id) => id.trim()))];
  if (ids.some((id) => !/^\w[\w./:@+-]{0,159}$/.test(id) || id.includes("://") || id.includes(key)))
    return unavailable(
      "Check RAVEN_AI_MODELS. Use comma-separated model IDs up to 160 characters each, without spaces or secrets.",
    );
  url.pathname = url.pathname.replace(/\/+$/, "") + "/chat/completions";
  provider.models = ids.map((id) => ({ id, name: id }));
  return { provider, compatible: { endpoint: url.href, key } };
}

async function runCompatible(connection: Connection, request: Generation, signal: AbortSignal) {
  const config = connection.compatible;
  if (!config || request.images) throw new Problem("Select a configured text model.");
  const response = await fetch(config.endpoint, {
    method: "POST",
    redirect: "error",
    signal,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.key },
    body: JSON.stringify({
      model: request.model,
      stream: false,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.prompt },
      ],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403)
      throw new Problem("Check RAVEN_AI_API_KEY and model access on the Raven server.", 502);
    if (response.status === 429)
      throw new Problem("Provider limit reached. Check your quota or try again later.", 429);
    throw new Problem(
      "Check the provider’s base URL and Chat Completions model ID, then retry.",
      502,
    );
  }
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim() || text.includes(config.key))
    throw new Problem("The provider returned no usable text. Try another chat model.", 502);
  return text;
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

export function codexArgs(model: string, effort: string, imagePaths: string[] = []) {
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
    ...imagePaths.flatMap((path) => ["--image", path]),
    "-",
  ];
}
export function codexAnswer(stdout: string, requireComplete = false) {
  let text = "";
  let complete = false;
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (requireComplete && event.type === "turn.failed") throw incompleteCapture();
    if (event.type === "turn.completed") complete = true;
    if (
      event.type === "item.completed" &&
      event.item?.type === "agent_message" &&
      typeof event.item.text === "string"
    )
      text = event.item.text;
  }
  if (requireComplete && !complete) throw incompleteCapture();
  return text;
}
async function runCodex(connection: Connection, request: Generation, signal: AbortSignal) {
  if (!connection.binary || !connection.home) throw new Problem("Codex unavailable.");
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "aara-chat-"));
  try {
    const images = request.images ?? [];
    const imagePaths: string[] = [];
    for (const [index, image] of images.entries()) {
      const name = images.length === 1 ? "reference" : `page-${index + 1}`;
      const imagePath = NodePath.join(
        directory,
        name + (image.mime === "image/png" ? ".png" : ".jpg"),
      );
      await NodeFSP.writeFile(imagePath, image.base64, {
        encoding: "base64",
        flag: "wx",
        mode: 0o600,
        signal,
      });
      imagePaths.push(imagePath);
    }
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
        codexArgs(request.model, request.effort, imagePaths),
        { env, cwd: directory, windowsHide: true, signal, maxBuffer: 2_000_000, encoding: "utf8" },
        (error, stdout) => (error ? reject(new Error("Codex failed")) : resolve(stdout)),
      );
      proc.stdin?.on("error", () => {});
      proc.stdin?.end(request.system + "\n\n" + request.prompt);
    });
    return codexAnswer(output, request.system === captureInstruction);
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
async function requireLocalVision(model: string, signal: AbortSignal) {
  const response = await fetch(ollama + "/show", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
    signal,
  });
  if (!response.ok) throw new Error();
  const info = await response.json();
  if (
    info.remote_host ||
    info.remote_model ||
    !Array.isArray(info.capabilities) ||
    !info.capabilities.includes("vision")
  )
    throw new Problem("Select a local Ollama model with vision support.");
}

async function generate(connection: Connection, request: Generation, signal: AbortSignal) {
  const { system, prompt, images } = request;
  if (connection.provider.kind === "codex") return runCodex(connection, request, signal);
  if (connection.provider.kind === "compatible") return runCompatible(connection, request, signal);
  const cloud = connection.provider.kind === "claude";
  if (images && !cloud) await requireLocalVision(request.model, signal);
  const message = {
    role: "user",
    content:
      cloud && images
        ? [
            ...images.map((image) => ({
              type: "image",
              source: { type: "base64", media_type: image.mime, data: image.base64 },
            })),
            { type: "text", text: prompt },
          ]
        : prompt,
    ...(!cloud && images ? { images: images.map((image) => image.base64) } : {}),
  };
  const res = await fetch(cloud ? claude + "/messages" : ollama + "/chat", {
    method: "POST",
    redirect: "error",
    signal,
    headers: { "Content-Type": "application/json", ...(cloud ? claudeHeaders() : {}) },
    body: JSON.stringify({
      model: request.model,
      ...(cloud
        ? { system, max_tokens: system === captureInstruction ? 4096 : 1500, messages: [message] }
        : {
            stream: false,
            ...(images && system !== imageInstruction ? { format: "json" } : {}),
            messages: [{ role: "system", content: system }, message],
          }),
    }),
  });
  if (!res.ok) throw new Error();
  const data = await res.json();
  // A model can close the JSON object early even when it ran out of room for the bill.
  if (
    system === captureInstruction &&
    (cloud
      ? data.stop_reason !== "end_turn"
      : data.done !== true || (data.done_reason != null && data.done_reason !== "stop"))
  )
    throw incompleteCapture();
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
  return [...accounts, local, cloud, compatibleConnection()];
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
    const agent = request.agent === true && !request.draft;
    const text = await execute(
      connection,
      {
        model: request.model,
        effort: request.effort,
        system: request.draft
          ? draftInstruction
          : agent
            ? ravenInstruction + "\n" + agentInstruction
            : ravenInstruction,
        prompt: request.prompt,
      },
      cancel,
    );
    if (!agent) return { text: text.slice(0, 16000) };
    try {
      return agentAnswer(text);
    } catch {
      throw new Problem(
        "Couldn’t verify the suggested action. Nothing changed. Try one action with complete details.",
        502,
      );
    }
  }
  async function vision(
    request: ReturnType<typeof captureRequest>,
    system: string,
    prompt: string,
    cancel: AbortSignal,
  ) {
    if (!known.length) await list();
    const connection = known.find((c) => c.provider.id === request.provider);
    if (
      !connection ||
      connection.provider.kind === "browser" ||
      connection.provider.kind === "compatible" ||
      !connection.provider.models.some((m) => m.id === request.model)
    )
      throw new Problem("Select an available vision provider and model.");
    return execute(
      connection,
      { model: request.model, effort: "", system, prompt, images: request.images },
      cancel,
    );
  }
  async function style(value: unknown, cancel: AbortSignal) {
    const request = styleRequest(value);
    const prompt = "Visual preferences (JSON string): " + JSON.stringify(request.preferences);
    return styleAnswer(
      await vision({ ...request, images: [request.image] }, styleInstruction, prompt, cancel),
    );
  }
  async function capture(value: unknown, cancel: AbortSignal) {
    const request = captureRequest(value);
    if (request.question) {
      const text = await vision(request, imageInstruction, request.question, cancel);
      return { text };
    }
    return captureAnswer(
      await vision(request, captureInstruction, "Transcribe this invoice.", cancel),
    );
  }
  async function execute(connection: Connection, request: Generation, cancel: AbortSignal) {
    if (active >= 3) throw new Problem("Three requests are running. Wait or stop one.", 429);
    active++;
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(120000)]);
    try {
      signal.throwIfAborted();
      const output = await run(connection, request, signal);
      signal.throwIfAborted();
      if (typeof output !== "string" || !output.trim()) throw new Error();
      return output.trim();
    } catch (error) {
      if (!signal.aborted && error instanceof Problem) throw error;
      throw new Problem(
        signal.aborted
          ? "Request stopped or timed out."
          : request.images
            ? connection.provider.name +
              " could not analyze the reference. Check vision support, sign-in and quota."
            : connection.provider.name +
              " could not respond. Check sign-in, model access and quota, then retry.",
        502,
      );
    } finally {
      active--;
    }
  }
  return { list, ask, style, capture };
}
