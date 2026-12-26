// oxlint-disable effecttsgo/node-builtin-import -- Tests for the standalone Node chat service.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { codexAccounts, codexAnswer, codexArgs, providerService } from "./providers.ts";
import type { ChatRequest, Provider } from "../chat.ts";

NodeTest.test(
  "Codex discovery only exposes signed-in profiles, visible models and public labels",
  async (t) => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-provider-"));
    t.after(() => NodeFS.rmSync(root, { recursive: true, force: true }));
    const settings = NodePath.join(root, "settings.json");
    const home = NodePath.join(root, "private-profile");
    NodeFS.mkdirSync(home);
    NodeFS.writeFileSync(NodePath.join(home, "auth.json"), "test-only");
    NodeFS.writeFileSync(
      NodePath.join(home, "models_cache.json"),
      JSON.stringify({
        models: [
          {
            visibility: "list",
            slug: "example",
            supported_reasoning_levels: [{ effort: "medium" }, { effort: "unlisted" }],
          },
          { visibility: "hide", slug: "private" },
          { visibility: "list", slug: "--invalid" },
        ],
      }),
    );
    NodeFS.writeFileSync(
      settings,
      JSON.stringify({
        providerInstances: {
          first: {
            driver: "codex",
            displayName: "sample@example.invalid",
            config: { shadowHomePath: home, homePath: root },
          },
          other: { driver: "codex", config: { homePath: root } },
          ignored: {
            driver: "codex",
            enabled: false,
            config: { homePath: home },
            displayName: "disabled",
          },
        },
      }),
    );
    const service = providerService(() => codexAccounts(settings, root, "test-cli"));
    const list = await service.list();
    NodeAssert.equal(list.length, 1);
    NodeAssert.deepEqual(list[0]?.models, [
      { id: "example", name: "example", efforts: ["medium"] },
    ]);
    NodeAssert.doesNotMatch(
      JSON.stringify(list),
      /private-profile|sample@|test-cli|test-only|disabled/,
    );
  },
);
const provider: Provider = {
  id: "first",
  kind: "codex",
  name: "Codex",
  models: [{ id: "example", name: "Example", efforts: ["medium"] }],
};
const message: ChatRequest = {
  provider: "first",
  model: "example",
  effort: "medium",
  prompt: "Test",
  draft: false,
};
NodeTest.test("invalid provider and model combinations never reach a provider", async () => {
  let runs = 0;
  const service = providerService(
    async () => [{ provider }],
    async () => {
      runs++;
      return "ok";
    },
  );
  const signal = new AbortController().signal;
  for (const override of [
    { model: "other" },
    { provider: "second" },
    { effort: "high" },
    { draft: 1 },
    { prompt: " " },
    { prompt: "X".repeat(32001) },
  ])
    await NodeAssert.rejects(
      service.ask({ ...message, ...override }, signal),
      /Check the provider/,
    );
  NodeAssert.equal(runs, 0);
  NodeAssert.deepEqual(await service.ask(message, signal), { text: "ok" });
  NodeAssert.equal(runs, 1);
});
NodeTest.test(
  "provider failure hides internal output and cancellation reaches the runner",
  async () => {
    const service = providerService(
      async () => [{ provider }],
      async (_connection, _request, signal) => {
        signal.throwIfAborted();
        throw new Error("private provider output");
      },
    );
    const ctrl = new AbortController();
    await NodeAssert.rejects(service.ask(message, ctrl.signal), {
      message: "Codex could not respond. Check sign-in, model access and quota, then retry.",
    });
    ctrl.abort();
    await NodeAssert.rejects(service.ask(message, ctrl.signal), /stopped/);
  },
);
NodeTest.test(
  "CLI uses read-only ephemeral sessions and returns only the last assistant text",
  () => {
    const args = codexArgs("example", "medium");
    NodeAssert.ok(args.includes("--ephemeral") && args.includes("read-only"));
    NodeAssert.deepEqual(args.slice(-5), ["--model", "example", "--effort", "medium", "-"]);
    const events = [
      { type: "item.completed", item: { type: "agent_message", text: "Starting" } },
      { type: "item.completed", item: { type: "agent_message", text: "Ready" } },
      { type: "item.completed", item: { type: "reasoning", text: "Excluded" } },
    ];
    NodeAssert.equal(codexAnswer(events.map((x) => JSON.stringify(x)).join("\n")), "Ready");
  },
);
