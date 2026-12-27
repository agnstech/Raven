import type { Route } from "./books";

// Reopening a tab must never replay an assistant proposal or a partial upload or payment.
export function tabDestination(route: Route, previous?: Route): Route {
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
