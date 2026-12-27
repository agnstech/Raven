import type { Route } from "./books";
import { canOpen, type Member } from "./members";

export type WorkspaceNavigation = readonly (readonly [Route["page"], string, ...unknown[]])[];
export type Tab = { active: Route["page"]; label: string; route: Route };

export function workspaceKey(companyId: string, member: Member | undefined) {
  return "raven.workspace.v1." + JSON.stringify([companyId, member?.id ?? null]);
}

export function workspaceSection(page: Route["page"]): Route | undefined {
  switch (page) {
    case "home":
    case "control":
    case "daybook":
    case "quotations":
    case "sales":
    case "orders":
    case "purchases":
    case "notes":
    case "payments":
    case "advances":
    case "vouchers":
    case "banking":
    case "contacts":
    case "inventory":
    case "ledger":
    case "reports":
    case "gst":
    case "gstrmatch":
    case "portal":
    case "ageing":
    case "yearEnd":
    case "audit":
      return { page };
  }
}

// Persist only section identifiers. A live tab's route can contain document details or an action.
export function workspaceSnapshot(open: Tab[], active: Route["page"]) {
  const pages = open.map((tab) => tab.active).filter((page) => workspaceSection(page));
  return JSON.stringify({ pages, active: pages.includes(active) ? active : "home" });
}

export function restoreWorkspace(
  raw: string | null,
  member: Member | undefined,
  navigation: WorkspaceNavigation,
) {
  const home = { page: "home" } as const;
  const open: Tab[] = [{ active: "home", label: "Overview", route: home }];
  let current: Route = home;
  if (raw) {
    let saved: unknown;
    try {
      saved = JSON.parse(raw);
    } catch {
      return { open, current };
    }
    if (saved && typeof saved === "object" && "pages" in saved && Array.isArray(saved.pages)) {
      const available = new Map(navigation.map(([page, label]) => [page, label]));
      for (const page of saved.pages) {
        const label = available.get(page);
        if (!label || open.some((tab) => tab.active === page)) continue;
        const route = workspaceSection(page);
        if (!route || (member && !canOpen(member, route))) continue;
        open.push({ active: route.page, label, route });
        if ("active" in saved && saved.active === page) current = route;
      }
    }
  }
  return { open, current };
}

// Reopening a tab must never replay an assistant proposal or a partial upload or payment.
export function tabDestination(route: Route, previous?: Route): Route {
  if (route.page === "invoice" && route.payment) return { page: "invoice", id: route.id };
  if (route.page === "portal" && route.generateFrom) {
    const destination = { ...route };
    delete destination.generateFrom;
    return destination;
  }
  if (route.page === "vouchers" && route.expense) return previous ?? { page: "vouchers" };
  if (route.page === "compose" && route.suggestion)
    return previous ?? { page: route.kind === "sale" ? "sales" : "purchases" };
  if (route.page === "quotations" && route.suggestion) return previous ?? { page: "quotations" };
  if (route.page === "capture") return previous ?? { page: "purchases" };
  if (route.page === "advances" && (route.create || route.invoiceId))
    return previous ?? { page: "advances" };
  if (route.page === "allocate") return previous ?? { page: "payments" };
  return route;
}
