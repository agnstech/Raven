import { afterEach, expect, it, vi } from "vite-plus/test";
import { promptFor, readHistory, saveHistory } from "./conversations";

const key = "aara.chat.v2.fixture";
const choice = { provider: "test", model: "m", effort: "" };
const turn = {
  id: "1",
  question: "private",
  answer: { text: "reply", links: [] },
  provider: "test",
  scope: "none",
  revision: 1,
};
const thread = { id: "a", title: "Chat", choice, turns: [turn] };
function storage(raw: string | null) {
  const items = new Map<string, string>();
  if (raw !== null) items.set(key, raw);
  const api = {
    getItem: (name: string) => items.get(name) ?? null,
    setItem: vi.fn((name: string, value: string) => {
      items.set(name, value);
    }),
  };
  vi.stubGlobal("localStorage", api);
  return api;
}
afterEach(() => {
  vi.unstubAllGlobals();
});

it("saves a fresh thread ID for draft restoration", () => {
  storage(null);
  const first = readHistory(key);
  saveHistory(key, first, first.store);
  expect(readHistory(key).store).toEqual(first.store);
});

it("keeps readable turns and backs up the exact original only when edited", () => {
  const raw = JSON.stringify({
    current: "missing",
    threads: [
      null,
      {
        ...thread,
        choice: { provider: "test", model: "m" },
        turns: [null, turn, { ...turn, id: "2", answer: { text: "draft", links: [null] } }],
      },
    ],
  });
  const api = storage(raw);
  const first = readHistory(key);
  expect(first.store.current).toBe("a");
  const restored = first.store.threads[0]!;
  expect(restored.choice).toEqual(choice);
  expect(restored.turns.map((t) => t.answer.text)).toEqual(["reply", "draft"]);
  expect(promptFor(restored, "next", 1, "none", "")).not.toContain("draft");
  saveHistory(key, first, first.store);
  expect(api.setItem).not.toHaveBeenCalled();
  const edited = { ...first.store, threads: [{ ...restored, title: "Edited" }] };
  saveHistory(key, first, edited);
  expect(api.getItem(key + ".recovery")).toBe(raw);
  expect(readHistory(key).store).toEqual(edited);
});

it.each(["{", "null", '{"threads":[null]}'])(
  "preserves unreadable history %s and saves new chats",
  (raw) => {
    const api = storage(raw);
    const first = readHistory(key);
    saveHistory(key, first, first.store);
    expect(api.setItem).not.toHaveBeenCalled();
    const edited = {
      ...first.store,
      threads: first.store.threads.map((t) => ({ ...t, title: "New message" })),
    };
    saveHistory(key, first, edited);
    expect(api.getItem(key + ".recovery")).toBe(raw);
    expect(readHistory(key).store).toEqual(edited);
  },
);

it("protects newer tab data and the original if backup fails", () => {
  const raw = JSON.stringify({ threads: [thread, null] });
  const api = storage(raw);
  const first = readHistory(key);
  api.setItem.mockImplementationOnce(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  expect(saveHistory(key, first, { ...first.store }).warning).toContain("full");
  expect(api.getItem(key)).toBe(raw);
  api.setItem(key, "newer");
  expect(saveHistory(key, first, { ...first.store }).warning).toContain("Another tab");
  expect(api.getItem(key)).toBe("newer");
});

it("reports unavailable storage separately", () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw new Error("blocked");
    },
  });
  expect(readHistory(key).warning).toContain("Cannot access");
});

it("preserves earlier recovery copies when another repair is needed", () => {
  const raw = JSON.stringify({ threads: [thread, null] });
  const api = storage(raw);
  api.setItem(key + ".recovery", "earlier");
  const first = readHistory(key);
  const edited = { ...first.store };
  saveHistory(key, first, edited);
  expect(api.getItem(key + ".recovery")).toBe("earlier");
  expect(api.getItem(key + ".recovery.2")).toBe(raw);
  expect(readHistory(key).store).toEqual(edited);
});
