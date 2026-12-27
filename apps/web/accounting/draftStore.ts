import {
  available,
  fingerprint,
  openRecovery,
  type Candidate,
  type Collection,
  type Snapshot,
} from "./draftRecovery";
import type { Books, Route, ScreenProps, Template } from "./books";

type EditorRoute = Extract<Route, { page: "compose" | "quotations" }>;
type Resume = { companyId: string; route: EditorRoute; label: string };
type Source =
  | {
      collection: "invoices" | "orders" | "quotations";
      record: Books["invoices" | "orders" | "quotations"][number];
    }
  | { collection: "template"; companyId: string; record: Template };

export type DraftConflict = {
  title: string;
  local: unknown;
  latest: Source["record"] | undefined;
  canKeep: boolean;
  current: () => boolean;
  resolve: (keep: boolean) => void;
};
const readers = new Set<(books: Books) => DraftConflict[]>();
export function draftConflicts(books: Books) {
  return Array.from(readers).flatMap((read) => read(books));
}

function latestSource(books: Books, source: Source): Source | undefined {
  if (source.collection === "template")
    return books.company ? { ...source, record: books.company.template } : undefined;
  const record = books[source.collection].find((item) => item.id === source.record.id);
  return record && { ...source, record };
}

type Session = {
  company: string;
  revision: number;
  save: (id: string, operation: (vault: ReturnType<typeof openRecovery>) => void) => void;
};
let active: Session | undefined;
const copies = new Map<string, Candidate>();
const identity = (collection: Collection, key: string) => JSON.stringify([collection, key]);

export function connectRecovery(
  p: ScreenProps,
  notify: (entries: Candidate[]) => void,
  warn: () => void,
) {
  const company = p.books.company.id;
  const operator = p.member?.id ?? "owner";
  const role = p.member?.role;
  const controller = new AbortController();
  let vault: ReturnType<typeof openRecovery> | undefined;
  const queue = new Map<string, Parameters<Session["save"]>[1]>();
  const session: Session = {
    company,
    revision: p.books.revision,
    save(id, operation) {
      if (!vault) {
        queue.set(id, operation);
        return;
      }
      try {
        operation(vault);
      } catch {
        warn();
      }
    },
  };
  active = session;
  function stop() {
    controller.abort();
    vault?.close();
    vault = undefined;
    queue.clear();
    if (active === session) active = undefined;
    window.removeEventListener("raven-clear-drafts", lock);
  }
  function lock() {
    copies.clear();
    stop();
  }
  window.addEventListener("raven-clear-drafts", lock);
  async function start() {
    const response = await fetch("/api/draft-key?companyId=" + encodeURIComponent(company), {
      headers: { "X-Aara": "1", "X-Raven-User": operator },
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    });
    if (controller.signal.aborted) return;
    if (response.status === 401 || response.status === 409)
      window.dispatchEvent(new Event("raven-access"));
    if (!response.ok) throw new Error("Recovery unavailable");
    const body = await response.json();
    if (controller.signal.aborted) return;
    vault = openRecovery(window.localStorage, company, operator, body.key);
    for (const [id, operation] of queue) session.save(id, operation);
    queue.clear();
    const { entries, damaged } = vault.list();
    if (damaged) warn();
    notify(
      entries.filter(
        ({ snapshot: s }) =>
          (!role || role === "accountant" || (role === "clerk" && s.collection === "invoices")) &&
          !copies.has(identity(s.collection, s.key)),
      ),
    );
  }
  const ready = start().catch(() => {
    if (!controller.signal.aborted) {
      queue.clear();
      session.save = warn;
      warn();
    }
  });
  return {
    ready,
    stop,
    revision(value: number) {
      session.revision = value;
    },
    decide(candidate: Candidate, books: ScreenProps["books"], resume: boolean) {
      const { snapshot: s, token } = candidate;
      if (active !== session || !vault || books.company.id !== company) return false;
      try {
        if (!resume) return vault.discard(candidate);
        const store = stores[s.collection];
        if (!available(s, books) || store.has(s.key) || !vault.current(s, token)) return false;
        const record = books[s.collection].find((item) => item.id === s.route.id);
        copies.set(identity(s.collection, s.key), candidate);
        store.restore(
          s.key,
          s.value,
          s.route.page === "orders"
            ? undefined
            : { companyId: company, route: s.route, label: s.label },
          s.source && record ? { collection: s.collection, record } : undefined,
        );
        return true;
      } catch {
        warn();
        return false;
      }
    },
  };
}

function makeStore<T>(collection?: Collection) {
  const drafts = new Map<string, { value: T; resume?: Resume; source?: Source }>();
  function conflicts(books: Books) {
    const result: DraftConflict[] = [];
    for (const [key, draft] of drafts) {
      const { source } = draft;
      if (!source) continue;
      const company =
        source.collection === "template" ? source.companyId : source.record.company.id;
      if (company !== books.company?.id) continue;
      const latest = latestSource(books, source);
      if (JSON.stringify(latest?.record) === JSON.stringify(source.record)) continue;
      const title =
        source.collection === "template"
          ? "Invoice style"
          : "kind" in source.record
            ? (source.record.kind === "sale" ? "Sales invoice" : "Purchase bill") +
              " · " +
              source.record.party.name
            : source.record.number + " · " + source.record.party.name;
      const canKeep =
        !!latest && (latest.collection === "template" || latest.record.status === "draft");
      result.push({
        title,
        local: draft.value,
        latest: latest?.record,
        canKeep,
        current: () => drafts.get(key) === draft,
        resolve(keep) {
          if (drafts.get(key) !== draft) return;
          if (!keep) remove(key);
          else if (canKeep && latest) draft.source = latest;
        },
      });
    }
    return result;
  }
  function warn(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = true;
  }
  function clear() {
    if (collection) for (const key of drafts.keys()) copies.delete(identity(collection, key));
    drafts.clear();
    readers.delete(conflicts);
    window.removeEventListener("beforeunload", warn);
    window.removeEventListener("raven-clear-drafts", clear);
  }
  function remove(key: string) {
    if (collection && active && key.startsWith(active.company + ":")) {
      const id = identity(collection, key);
      active.save(id, (vault) => {
        const copy = copies.get(id);
        copies.delete(id);
        if (copy && !vault.discard(copy)) throw new Error("Draft changed");
      });
    }
    drafts.delete(key);
    if (!drafts.size) clear();
  }
  function restore(key: string, value: T, resume?: Resume, source?: Source) {
    if (!drafts.size) {
      readers.add(conflicts);
      window.addEventListener("beforeunload", warn);
      window.addEventListener("raven-clear-drafts", clear);
    }
    const original = drafts.get(key)?.source ?? source;
    drafts.set(key, { value, ...(resume && { resume }), ...(original && { source: original }) });
    return original;
  }
  return {
    restore,
    get: (key: string) => drafts.get(key)?.value,
    has: (key: string) => drafts.has(key),
    set(key: string, value: T, resume?: Resume, source?: Source) {
      const original = restore(key, value, resume, source);
      if (
        !active ||
        !collection ||
        !key.startsWith(active.company + ":") ||
        original?.collection === "template"
      )
        return;
      if (!resume && collection !== "orders") return;
      const snapshot: Snapshot = {
        collection,
        key,
        value,
        route: resume?.route ?? {
          page: "orders",
          create: true,
          ...(original && { id: original.record.id }),
        },
        label: resume?.label ?? "Purchase order",
        ...(original && { source: fingerprint(original.record) }),
        revision: active.revision,
        saved: Date.now(),
      };
      const id = identity(collection, key);
      active.save(id, (vault) => {
        const token = vault.write(snapshot, copies.get(id)?.token ?? null);
        copies.set(id, { snapshot, token });
      });
    },
    delete: remove,
    unfinished(companyId: string, kind: "sale" | "purchase" | "quotation") {
      return Array.from(drafts).flatMap(([key, { resume }]) => {
        if (!resume || resume.companyId !== companyId) return [];
        const { route, label } = resume;
        return (route.page === "compose" ? route.kind : "quotation") === kind
          ? [{ key, route, label }]
          : [];
      });
    },
  };
}

const stores = {
  invoices: makeStore<unknown>("invoices"),
  quotations: makeStore<unknown>("quotations"),
  orders: makeStore<unknown>("orders"),
};
export function createDraftStore<T>(collection?: Collection) {
  return collection ? (stores[collection] as ReturnType<typeof makeStore<T>>) : makeStore<T>();
}
export const billingDrafts = stores.invoices;
