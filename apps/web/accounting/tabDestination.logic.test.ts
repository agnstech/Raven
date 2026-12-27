import { expect, it } from "vite-plus/test";
import {
  restoreWorkspace,
  tabDestination,
  workspaceKey,
  workspaceSnapshot,
} from "./tabDestination";

const navigation = [
  ["home", "Overview"],
  ["yearEnd", "Year-end close"],
  ["sales", "Sales invoices"],
  ["purchases", "Purchase bills"],
  ["portal", "E-invoice & e-way bills"],
  ["import", "Import contacts"],
  ["settings", "Settings"],
] as const;

it("persists only section names and restores clean top-level destinations", () => {
  const saved = workspaceSnapshot(
    [
      { active: "purchases", label: "Review PDF", route: { page: "capture" } },
      {
        active: "sales",
        label: "Draft",
        route: { page: "compose", kind: "sale", id: "private-id" },
      },
      {
        active: "portal",
        label: "Generate",
        route: { page: "portal", generateFrom: "list", invoiceId: "private-id", month: "2026-11" },
      },
      { active: "import", label: "Import", route: { page: "import" } },
    ],
    "portal",
  );
  expect(JSON.parse(saved)).toEqual({ pages: ["purchases", "sales", "portal"], active: "portal" });
  const restored = restoreWorkspace(saved, undefined, navigation);
  expect(restored.open.map((tab) => tab.route)).toEqual([
    { page: "home" },
    { page: "purchases" },
    { page: "sales" },
    { page: "portal" },
  ]);
  expect(restored.current).toEqual({ page: "portal" });
});

it("ignores stale, restricted and malformed tab data across operators and companies", () => {
  const member = { id: "owner", username: "Sample", role: "viewer", companyId: "test" } as const;
  expect(workspaceKey("test", member)).not.toBe(workspaceKey("test", undefined));
  expect(workspaceKey("test", member)).not.toBe(workspaceKey("other", member));
  const saved = JSON.stringify({
    pages: [
      "yearEnd",
      "sales",
      "unknown",
      "settings",
      "home",
      "sales",
      { page: "purchases", create: true },
    ],
    active: "yearEnd",
  });
  const restored = restoreWorkspace(saved, member, navigation);
  expect(restored.current).toEqual({ page: "home" });
  expect(restored.open.map((tab) => tab.active)).toEqual(["home", "sales"]);
  expect(restoreWorkspace("{", member, navigation).open.map((tab) => tab.active)).toEqual(["home"]);
});

it("reopens the saved references without restarting e-way generation", () => {
  const detail = { page: "portal", invoiceId: "inv1", month: "2026-12" } as const;
  for (const generateFrom of ["invoice", "list", "register"] as const)
    expect(tabDestination({ ...detail, generateFrom })).toEqual(detail);
});

it("returns to registers without replaying a proposed expense or document", () => {
  const expense = { cash: "Cash", memo: "Taxi", amount: "125", date: "2026-12-20" } as const;
  expect(tabDestination({ page: "vouchers", create: true, expense })).toEqual({ page: "vouchers" });
  const suggestion = {
    customer: "Arun",
    item: { description: "Notebook", quantity: 1, rate: 100, taxBps: 0, hsn: "", unit: "" },
  };
  expect(tabDestination({ page: "compose", kind: "sale", suggestion })).toEqual({ page: "sales" });
  expect(tabDestination({ page: "quotations", create: true, suggestion })).toEqual({
    page: "quotations",
  });
  const draft = { page: "compose", kind: "purchase", id: "draft-1" } as const;
  expect(tabDestination(draft)).toEqual(draft);
  expect(tabDestination({ page: "capture" }, draft)).toEqual(draft);
  expect(tabDestination({ page: "capture" })).toEqual({ page: "purchases" });
  expect(tabDestination({ page: "allocate", partyId: "customer" })).toEqual({ page: "payments" });
});
