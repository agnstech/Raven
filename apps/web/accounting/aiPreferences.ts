import { useEffect, useSyncExternalStore } from "react";
import { initialSelection, type Provider, type Selection } from "./chat";
import { browserModel } from "./draft";

export const kinds = ["codex", "claude", "compatible", "ollama", "browser"] as const;
type Kind = Provider["kind"];
export type Preferences = {
  hidden: Kind[];
  profiles: Partial<Record<Kind, string>>;
  defaultChoice: Selection;
};

const storageKey = "raven.ai.v1";
const empty: Preferences = { hidden: [], profiles: {}, defaultChoice: initialSelection };

export function parsePreferences(raw: string | null): Preferences {
  if (!raw) return empty;
  const data = JSON.parse(raw);
  const choice = data?.defaultChoice;
  if (
    !Array.isArray(data?.hidden) ||
    !data.hidden.every((k: Kind) => kinds.includes(k)) ||
    !data.profiles ||
    typeof data.profiles !== "object" ||
    typeof choice?.provider !== "string" ||
    typeof choice.model !== "string" ||
    typeof choice.effort !== "string"
  )
    throw new Error("Invalid AI preferences");
  const profiles: Preferences["profiles"] = {};
  for (const kind of kinds) {
    const id = data.profiles[kind];
    if (id !== undefined && (typeof id !== "string" || !id)) throw new Error("Invalid profile");
    if (id) profiles[kind] = id;
  }
  return {
    hidden: data.hidden,
    profiles,
    defaultChoice: { provider: choice.provider, model: choice.model, effort: choice.effort },
  };
}

export function modelsForChat(providers: Provider[], prefs: Preferences) {
  const visible = kinds.flatMap((kind) => {
    if (prefs.hidden.includes(kind)) return [];
    const id = prefs.profiles[kind];
    const item = providers.find((p) => p.kind === kind && (!id || p.id === id) && p.models.length);
    return item ? [item] : [];
  });
  const first = visible.find((p) => p.kind !== "compatible") ?? visible[0];
  const choice =
    prefs.defaultChoice.provider || !first
      ? prefs.defaultChoice
      : { provider: first.id, model: first.models[0]!.id, effort: "" };
  return { visible, choice };
}

export function resolveModel(providers: Provider[], choice: Selection) {
  const provider = providers.find((p) => p.id === choice.provider);
  const model = provider?.models.find((m) => m.id === choice.model);
  return {
    provider,
    model,
    choice:
      !choice.effort || model?.efforts?.includes(choice.effort)
        ? choice
        : { ...choice, effort: "" },
  };
}

export function modelsForStyle(
  providers: Provider[],
  prefs: Preferences,
  selected: Pick<Selection, "provider" | "model">,
) {
  const { visible, choice } = modelsForChat(providers, prefs);
  const available = visible.filter((p) => p.kind !== "browser" && p.kind !== "compatible");
  // A retired or hidden selection needs a new decision before sharing the image.
  const preferred = selected.provider ? selected : choice;
  const provider = available.find((p) => p.id === preferred.provider);
  const model = preferred.model
    ? provider?.models.find((m) => m.id === preferred.model)
    : provider?.models[0];
  return { available, provider, model };
}

export function effortName(effort: string) {
  return effort === "xhigh"
    ? "Extra high"
    : effort
      ? effort[0]!.toUpperCase() + effort.slice(1)
      : "Auto";
}

function readPreferences() {
  try {
    return { prefs: parsePreferences(localStorage.getItem(storageKey)), warning: "" };
  } catch {
    return {
      prefs: { ...empty, hidden: [...kinds] },
      warning: "AI preferences couldn’t be read. Choose which providers to show in Settings.",
    };
  }
}

type Catalog = {
  providers: Provider[];
  device: Awaited<ReturnType<typeof browserModel>>;
  loading: boolean;
  failed: boolean;
  prefs: Preferences;
  warning: string;
};
let state: Catalog = {
  providers: [],
  device: undefined,
  loading: false,
  failed: false,
  ...(typeof window === "undefined" ? { prefs: empty, warning: "" } : readPreferences()),
};
const snapshot = () => state;
const listeners = new Set<() => void>();
function update(next: Partial<Catalog>) {
  state = { ...state, ...next };
  for (const notify of listeners) notify();
}
function sync(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) update(readPreferences());
}
function subscribe(notify: () => void) {
  if (!listeners.size) {
    window.addEventListener("storage", sync);
    if (!state.warning) update(readPreferences());
  }
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) window.removeEventListener("storage", sync);
  };
}
export function savePreferences(prefs: Preferences) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(prefs));
    update({ prefs, warning: "" });
  } catch {
    update({
      prefs,
      warning: "Storage unavailable. These preferences apply only until you reload.",
    });
  }
}
export function parseProviders(items: unknown): Provider[] {
  if (
    !Array.isArray(items) ||
    !items.every(
      (p: Provider) =>
        typeof p?.id === "string" &&
        !!p.id &&
        kinds.includes(p.kind) &&
        typeof p.name === "string" &&
        (p.account === undefined || typeof p.account === "string") &&
        (p.setup === undefined || typeof p.setup === "string") &&
        Array.isArray(p.models) &&
        p.models.every(
          (model) =>
            typeof model?.id === "string" &&
            !!model.id &&
            typeof model.name === "string" &&
            (model.efforts === undefined ||
              (Array.isArray(model.efforts) &&
                model.efforts.every((value) => typeof value === "string"))),
        ),
    )
  )
    throw new Error("Invalid model catalog");
  return items;
}
async function discover() {
  const response = await fetch("/api/providers", {
    headers: { "X-Aara": "1" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error();
  return parseProviders(await response.json());
}
export async function refreshProviders() {
  if (state.loading) return;
  update({ loading: true });
  const [providers, device] = await Promise.all([
    discover().catch(() => undefined),
    browserModel(),
  ]);
  const browser: Provider = {
    id: "browser",
    kind: "browser",
    name: "Browser",
    models: device?.ready ? [{ id: "device", name: "On-device AI" }] : [],
    setup: device ? "Download required" : "Unavailable",
  };
  update({
    loading: false,
    failed: providers === undefined,
    providers: [...(providers ?? []), browser],
    device,
  });
}

export function useAiProviders(active = true) {
  const catalog = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (active) void refreshProviders();
  }, [active]);
  return catalog;
}
