import { expect, it } from "vite-plus/test";
import { actionCategory, actionLabel, auditOptions, matchesAction } from "./auditFilters";

const events = ["pay", "setPeriodLock", "reversePayment", "pay", "futureEvent", "closeYear"].map(
  (action) => ({ action }),
);
it("shows only present categories and keeps unknown events discoverable", () => {
  expect(auditOptions(events, "")).toEqual({
    categories: ["Locks & year-end", "Other", "Payments & advances"],
    options: [],
  });
  expect(auditOptions(events, "Other").options).toEqual(["futureEvent"]);
  expect(actionLabel("futureEvent")).toBe("futureEvent");
});
it("offers unique exact actions within the selected category", () => {
  const category = actionCategory("pay");
  expect(auditOptions(events, category).options).toEqual(["pay", "reversePayment"]);
  expect(events.filter((e) => matchesAction(e.action, category, ""))).toHaveLength(3);
  expect(events.filter((e) => matchesAction(e.action, category, "pay"))).toHaveLength(2);
  expect(events.every((e) => matchesAction(e.action, "", ""))).toBe(true);
});
it("filters the whole history before paging without dropping earlier matches", () => {
  const history = Array.from({ length: 175 }, (_, i) => (i % 2 ? "pay" : "setPeriodLock"));
  expect(
    history.filter((key) => matchesAction(key, "Locks & year-end", "setPeriodLock")),
  ).toHaveLength(88);
});
