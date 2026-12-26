import type { Route } from "./books";

type EditorRoute = Extract<Route, { page: "compose" | "quotations" }>;
type Resume = { companyId: string; route: EditorRoute; label: string };

// Each store lives only in this tab. Keep unsaved work separate from posted books.
export function createDraftStore<T>() {
  const drafts = new Map<string, { value: T; resume?: Resume }>();
  function warn(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = true;
  }
  function clear() {
    drafts.clear();
    window.removeEventListener("beforeunload", warn);
    window.removeEventListener("raven-clear-drafts", clear);
  }
  return {
    get: (key: string) => drafts.get(key)?.value,
    has: (key: string) => drafts.has(key),
    set(key: string, value: T, resume?: Resume) {
      if (!drafts.size) {
        window.addEventListener("beforeunload", warn);
        window.addEventListener("raven-clear-drafts", clear);
      }
      drafts.set(key, resume ? { value, resume } : { value });
    },
    delete(key: string) {
      drafts.delete(key);
      if (!drafts.size) clear();
    },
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
