export type Column = {
  id: string;
  label: string;
  width: number;
  hidden?: boolean;
  pinned?: boolean;
  required?: boolean;
  numeric?: boolean;
};

export const documentColumns: Column[] = [
  { id: "contact", label: "Contact", width: 224, pinned: true, required: true },
  { id: "number", label: "Document", width: 145 },
  { id: "status", label: "Status", width: 110 },
  { id: "net", label: "Net total", width: 152, numeric: true },
  { id: "date", label: "Date", width: 125 },
  { id: "due", label: "Due date", width: 125 },
  { id: "balance", label: "Balance due", width: 148, numeric: true, hidden: true },
  { id: "reference", label: "Reference", width: 155, hidden: true },
  { id: "gstin", label: "GSTIN", width: 174, hidden: true },
  { id: "subtotal", label: "Subtotal", width: 138, numeric: true, hidden: true },
  { id: "tax", label: "Tax", width: 130, numeric: true, hidden: true },
  { id: "total", label: "Gross total", width: 145, numeric: true, hidden: true },
  { id: "notes", label: "Adjustments", width: 145, numeric: true, hidden: true },
  { id: "paid", label: "Paid / applied", width: 145, numeric: true, hidden: true },
];

export const statuses = ["All", "Open", "Overdue", "Paid", "Settled", "Draft", "Void"];
export type Filters = { filter: string; search: string; month: string };
export type Layout = { columns: Column[]; preview: boolean };
export type SavedView = Layout & Filters & { name: string };
export type Preferences = Layout & { views: SavedView[] };

export function registerKey(company: string, member: string | undefined, kind: string) {
  return "raven.register.v1." + JSON.stringify([company, member ?? null, kind]);
}

export const minWidth = 100;
export const maxWidth = 460;
export function columnWidth(width: number) {
  return Math.round(Math.max(minWidth, Math.min(width, maxWidth)));
}

export function pinnedFirst(columns: Column[]) {
  return columns.toSorted((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readLayout(value: unknown): Layout {
  const saved = record(value) ? value : {};
  const remaining = new Map(documentColumns.map((column) => [column.id, column]));
  const columns: Column[] = [];
  if (Array.isArray(saved.columns)) {
    for (const entry of saved.columns) {
      if (!record(entry) || typeof entry.id !== "string") continue;
      const column = remaining.get(entry.id);
      if (!column) continue;
      remaining.delete(column.id);
      const hidden = !column.required && entry.hidden === true;
      columns.push({
        ...column,
        width:
          typeof entry.width === "number" && Number.isFinite(entry.width)
            ? columnWidth(entry.width)
            : column.width,
        hidden,
        pinned: !hidden && entry.pinned === true,
      });
    }
  }
  return {
    columns: pinnedFirst([...columns, ...remaining.values()]),
    preview: saved.preview === true,
  };
}

export function readPreferences(raw: string | null): Preferences {
  const views: SavedView[] = [];
  const defaults = { columns: documentColumns, preview: false, views };
  if (!raw) return defaults;
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!record(saved)) return defaults;
  if (Array.isArray(saved.views)) {
    for (const view of saved.views) {
      if (!record(view)) continue;
      const { name, filter, search, month } = view;
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 48 ||
        typeof filter !== "string" ||
        !statuses.includes(filter) ||
        typeof search !== "string" ||
        typeof month !== "string" ||
        (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) ||
        views.some((item) => item.name.toLowerCase() === name.trim().toLowerCase())
      )
        continue;
      views.push({ name: name.trim(), filter, search, month, ...readLayout(view) });
    }
  }
  return { ...readLayout(saved), views };
}

export function serializePreferences(preferences: Preferences) {
  return JSON.stringify(preferences, (key, value) =>
    key === "columns"
      ? (value as Column[]).map(({ id, width, hidden, pinned }) => ({ id, width, hidden, pinned }))
      : value,
  );
}
