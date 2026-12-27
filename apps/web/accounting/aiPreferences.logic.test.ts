import { expect, it } from "vite-plus/test";
import type { Provider } from "./chat";
import {
  modelsForChat,
  modelsForStyle,
  parsePreferences,
  parseProviders,
  resolveModel,
} from "./aiPreferences";

const profile: Provider = {
  kind: "codex",
  name: "Codex",
  id: "work",
  account: "Work",
  models: [{ id: "chat", name: "Chat", efforts: ["low", "high"] }],
};
const other = { ...profile, id: "personal", account: "Personal" };
const local: Provider = { ...profile, kind: "ollama", id: "ollama", name: "Ollama" };
const defaultChoice = { provider: "work", model: "chat", effort: "high" };
const prefs = parsePreferences(
  JSON.stringify({ profiles: { codex: "work" }, defaultChoice, hidden: [] }),
);

it("rejects damaged discovery results before they can crash Chat or change its destination", () => {
  expect(parseProviders([profile, { ...local, models: [] }])).toHaveLength(2);
  for (const invalid of [null, { name: "Invalid" }, { ...profile.models[0], efforts: [null] }])
    expect(() => parseProviders([{ ...profile, models: [invalid] }, other])).toThrow();
});

it("keeps the chosen profile when accounts reorder and never redirects missing accounts", () => {
  expect(modelsForChat([other, profile, local], prefs)).toEqual({
    visible: [profile, local],
    choice: defaultChoice,
  });
  for (const catalog of [
    modelsForChat([other, local], prefs),
    modelsForChat([profile, local], { ...prefs, hidden: ["codex"] }),
  ]) {
    expect(catalog.visible).toEqual([local]);
    expect(resolveModel(catalog.visible, catalog.choice).model).toBeUndefined();
  }
});

it("blocks a removed model and drops unsupported reasoning before sending", () => {
  expect(resolveModel([profile], { ...defaultChoice, model: "retired" }).model).toBeUndefined();
  expect(resolveModel([profile], { ...defaultChoice, effort: "xhigh" }).choice.effort).toBe("");
  expect(resolveModel([profile], defaultChoice).choice.effort).toBe("high");
});

it("offers only visible image destinations and never substitutes a missing account or model", () => {
  const providers: Provider[] = [
    other,
    profile,
    local,
    { ...profile, id: "browser", kind: "browser" },
    { ...profile, id: "compatible", kind: "compatible" },
  ];
  const none = { provider: "", model: "" };
  expect(modelsForStyle(providers, prefs, none)).toEqual({
    available: [profile, local],
    provider: profile,
    model: profile.models[0],
  });
  expect(modelsForStyle(providers, { ...prefs, hidden: ["codex"] }, defaultChoice)).toEqual({
    available: [local],
    provider: undefined,
    model: undefined,
  });
  for (const provider of ["personal", "browser", "compatible", "missing"]) {
    expect(modelsForStyle(providers, prefs, { provider, model: "chat" }).model).toBeUndefined();
  }
  expect(
    modelsForStyle(providers, prefs, { provider: "work", model: "retired" }).model,
  ).toBeUndefined();
  expect(modelsForStyle(providers, prefs, { provider: "ollama", model: "" }).model).toEqual(
    local.models[0],
  );
});

it("retains only preference fields and rejects unreadable visibility rules", () => {
  const restored = parsePreferences(
    JSON.stringify({
      ...prefs,
      key: "secret",
      profiles: { codex: "work", apiKey: "secret" },
      defaultChoice: { ...defaultChoice, endpoint: "secret" },
    }),
  );
  expect(restored).toEqual(prefs);
  expect(() => parsePreferences(JSON.stringify({ ...prefs, hidden: "codex" }))).toThrow();
});
