import { expect, it } from "vite-plus/test";
import { selectRow } from "./registerSelection";
import {
  documentColumns,
  readPreferences,
  registerKey,
  serializePreferences,
} from "./registerViews";

it("restores named views independently of subsequent changes to the working layout", () => {
  const saved = {
    name: "Outstanding bills",
    search: "Sample supplier",
    filter: "Open",
    month: "2026-12",
    preview: true,
    columns: documentColumns.map((column) =>
      column.id === "balance" ? { ...column, width: 190, hidden: false, pinned: true } : column,
    ),
  };
  const restored = readPreferences(
    serializePreferences({
      columns: documentColumns,
      preview: false,
      views: [saved],
    }),
  );
  expect(restored.preview).toBe(false);
  expect(restored.columns.find((item) => item.id === "balance")?.hidden).toBe(true);
  expect(restored.views[0]).toMatchObject({
    name: saved.name,
    filter: saved.filter,
    search: saved.search,
    month: saved.month,
    preview: true,
  });
  expect(restored.views[0]?.columns[1]).toMatchObject({
    id: "balance",
    width: 190,
    pinned: true,
    hidden: false,
  });
});

it("keeps document access available after a damaged or outdated layout is loaded", () => {
  const layout = readPreferences(
    JSON.stringify({
      columns: [
        { id: "contact", hidden: true, width: -1 },
        { id: "contact", hidden: false },
        { id: "removed" },
        { id: "net", label: "Incorrect", numeric: false },
      ],
      views: [null, { name: "Old", filter: "invalid", month: "", search: "" }],
    }),
  );
  expect(layout.views).toEqual([]);
  expect(layout.columns.map((item) => item.id).sort()).toEqual(
    documentColumns.map((item) => item.id).sort(),
  );
  expect(layout.columns[0]).toMatchObject({ id: "contact", hidden: false, required: true });
  expect(layout.columns[0]?.width).toBeGreaterThan(0);
  expect(layout.columns[1]).toMatchObject({ id: "net", label: "Net total", numeric: true });
  expect(readPreferences("{").columns).toEqual(documentColumns);
});

it("separates saved searches by company, signed-in member and document kind", () => {
  const keys = [
    registerKey("sample", undefined, "sales"),
    registerKey("sample", "owner", "sales"),
    registerKey("other", undefined, "sales"),
    registerKey("sample", undefined, "purchases"),
  ];
  expect(new Set(keys).size).toBe(keys.length);
});

it("extends a selection across pages in register order and shrinks it back to the anchor", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ id: String(60 - i) }));
  const start = selectRow(rows, { ids: new Set() }, "11");
  const across = selectRow(rows, start, "8", "8");
  expect([...across.ids]).toEqual(["11", "10", "9", "8"]);
  const back = selectRow(rows, across, "10", "9");
  expect([...back.ids]).toEqual(["11", "10"]);
  const single = selectRow(rows, back, "11");
  expect([...single.ids]).toEqual(["10"]);
});
