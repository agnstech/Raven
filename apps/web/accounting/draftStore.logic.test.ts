// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vite-plus/test";
import { defaultTemplate, type Books, type Invoice, type ScreenProps } from "./books";
import { openRecovery, type Candidate } from "./draftRecovery";
import { billingDrafts, connectRecovery, createDraftStore, draftConflicts } from "./draftStore";

const company = { id: "shop", template: defaultTemplate };
const original = {
  company,
  id: "one",
  status: "draft",
  kind: "purchase",
  party: { name: "Supplier" },
  notes: "original",
} as Invoice;
const source = { collection: "invoices", record: original } as const;
const updated = { ...original, notes: "remote" };
const snapshot = (invoices: Invoice[]) => ({ company: { ...company }, invoices }) as Books;
const clear = () => window.dispatchEvent(new Event("raven-clear-drafts"));
afterEach(() => {
  clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("checks the original saved version across edits and protects other companies and new drafts", () => {
  const drafts = createDraftStore<string>();
  drafts.set("new", "another draft");
  drafts.set("one", "local", undefined, source);
  drafts.set("one", "more work", undefined, { ...source, record: updated });
  expect(draftConflicts(snapshot([{ ...original }]))).toEqual([]);
  expect(
    draftConflicts({ ...snapshot([]), company: { ...original.company, id: "other" } }),
  ).toEqual([]);
  const [review] = draftConflicts(snapshot([updated]));
  expect(review).toMatchObject({ local: "more work", latest: updated, canKeep: true });
  review!.resolve(true);
  expect(draftConflicts(snapshot([updated]))).toEqual([]);
  expect(drafts.get("one")).toBe("more work");
  const [issued] = draftConflicts(snapshot([{ ...updated, status: "issued" }]));
  expect(issued?.canKeep).toBe(false);
  issued!.resolve(false);
  expect(drafts.has("one")).toBe(false);
  expect(drafts.get("new")).toBe("another draft");
});

it("does not discard newer input or retain a deleted document after the workspace locks", () => {
  const drafts = createDraftStore<string>();
  drafts.set("one", "input", undefined, source);
  const [deleted] = draftConflicts(snapshot([]));
  expect(deleted).toMatchObject({ canKeep: false, latest: undefined });
  drafts.set("one", "newer input", undefined, source);
  expect(deleted!.current()).toBe(false);
  deleted!.resolve(false);
  expect(drafts.get("one")).toBe("newer input");
  clear();
  expect(drafts.has("one")).toBe(false);
  expect(draftConflicts(snapshot([]))).toEqual([]);
});

it("reviews a changed invoice style independently from drafts in other stores", () => {
  const styles = createDraftStore<string>();
  const invoices = createDraftStore<string>();
  styles.set("same", "my layout", undefined, {
    collection: "template",
    companyId: company.id,
    record: defaultTemplate,
  });
  invoices.set("same", "my invoice", undefined, source);
  const next = snapshot([updated]);
  next.company!.template = { ...defaultTemplate, title: "Other layout" };
  const conflicts = draftConflicts(next);
  expect(conflicts).toHaveLength(2);
  conflicts.find((item) => item.title === "Invoice style")!.resolve(false);
  expect(styles.has("same")).toBe(false);
  expect(invoices.has("same")).toBe(true);
  expect(draftConflicts(next)).toHaveLength(1);
});

const secret = "ab".repeat(32);
const sample = {
  books: { ...snapshot([original]), revision: 2, orders: [], quotations: [] },
} as unknown as ScreenProps;
function connect() {
  const result = Promise.withResolvers<Candidate[]>();
  const session = connectRecovery(sample, result.resolve, () =>
    result.reject(new Error("Recovery failed")),
  );
  return { session, ready: result.promise };
}

it("encrypts all four editors, waits for explicit resume and removes saved or discarded work", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ key: secret })),
  );
  const first = connect();
  const quotes = createDraftStore<string>("quotations");
  const orders = createDraftStore<string>("orders");
  billingDrafts.set(
    "shop:edit:one",
    "private bill",
    {
      companyId: "shop",
      route: { page: "compose", kind: "purchase", id: "one" },
      label: "Supplier",
    },
    source,
  );
  billingDrafts.set("shop:new:sale::null", "private invoice", {
    companyId: "shop",
    route: { page: "compose", kind: "sale" },
    label: "Customer",
  });
  quotes.set("shop:new", "private quotation", {
    companyId: "shop",
    route: { page: "quotations", create: true },
    label: "Customer",
  });
  orders.set("shop:new", "private order");
  await first.ready;
  expect(localStorage.length).toBe(4);
  expect(JSON.stringify(localStorage)).not.toMatch(/private|shop|Supplier|Customer/);
  for (const [companyId, user] of [
    ["other", "owner"],
    ["shop", "staff"],
  ] as const) {
    expect(openRecovery(localStorage, companyId, user, secret).list().entries).toEqual([]);
  }
  clear();
  const next = connect();
  const entries = await next.ready;
  expect(entries).toHaveLength(4);
  expect(orders.has("shop:new")).toBe(false);
  const bill = entries.find((e) => e.snapshot.source)!;
  expect(next.session.decide(bill, { ...sample.books, invoices: [updated] }, true)).toBe(false);
  const order = entries.find((e) => e.snapshot.collection === "orders")!;
  expect(next.session.decide(order, { ...sample.books, revision: 3 }, true)).toBe(false);
  for (const entry of entries) {
    const s = entry.snapshot;
    const resume = s.collection !== "quotations";
    expect(next.session.decide(entry, sample.books, resume)).toBe(true);
    if (resume) {
      const store = createDraftStore<string>(s.collection);
      expect(store.get(s.key)).toBe(s.value);
      store.delete(s.key);
    }
  }
  expect(localStorage.length).toBe(0);
});

it("rejects stale actions from another tab and detects damaged ciphertext", () => {
  const now = Date.UTC(2026, 5, 1);
  vi.useFakeTimers({ now });
  const vault = openRecovery(localStorage, "shop", "owner", secret);
  const s = {
    collection: "orders",
    key: "shop:new",
    route: { page: "orders", create: true },
    value: "first",
    revision: 2,
    saved: now,
    label: "order",
  } as const;
  vault.write({ ...s, saved: now - 8 * 86400000 }, null);
  expect(vault.list().entries).toEqual([]);
  expect(localStorage.length).toBe(0);
  const token = vault.write(s, null);
  vault.write({ ...s, value: "second" }, token);
  expect(vault.discard({ snapshot: s, token })).toBe(false);
  expect(() => vault.write(s, token)).toThrow();
  expect(vault.list().entries[0]?.snapshot.value).toBe("second");
  const name = localStorage.key(0)!;
  localStorage.setItem(name, localStorage.getItem(name)!.slice(0, -2));
  expect(vault.list()).toEqual({ entries: [], damaged: true });
});

it("ignores a recovery key that arrives after lock", async () => {
  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", () => pending.promise);
  const notify = vi.fn();
  const session = connectRecovery(sample, notify, notify);
  const orders = createDraftStore<string>("orders");
  orders.set("shop:new", "private order");
  clear();
  pending.resolve(Response.json({ key: secret }));
  await session.ready;
  expect(notify).not.toHaveBeenCalled();
  expect(orders.has("shop:new")).toBe(false);
  expect(localStorage.length).toBe(0);
});
