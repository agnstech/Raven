// @vitest-environment jsdom
import { afterEach, expect, it } from "vite-plus/test";
import { defaultTemplate, type Books, type Invoice } from "./books";
import { createDraftStore, draftConflicts } from "./draftStore";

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
