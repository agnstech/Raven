import { expect, it } from "vite-plus/test";
import { tabDestination } from "./tabDestination";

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
