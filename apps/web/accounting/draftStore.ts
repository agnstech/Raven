import type { Books, Route, Template } from "./books";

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

// Each store lives only in this tab. Keep unsaved work separate from posted books.
export function createDraftStore<T>() {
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
    drafts.clear();
    readers.delete(conflicts);
    window.removeEventListener("beforeunload", warn);
    window.removeEventListener("raven-clear-drafts", clear);
  }
  function remove(key: string) {
    drafts.delete(key);
    if (!drafts.size) clear();
  }
  return {
    get: (key: string) => drafts.get(key)?.value,
    has: (key: string) => drafts.has(key),
    set(key: string, value: T, resume?: Resume, source?: Source) {
      if (!drafts.size) {
        readers.add(conflicts);
        window.addEventListener("beforeunload", warn);
        window.addEventListener("raven-clear-drafts", clear);
      }
      const original = drafts.get(key)?.source ?? source;
      drafts.set(key, { value, ...(resume && { resume }), ...(original && { source: original }) });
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

export const billingDrafts = createDraftStore<unknown>();
