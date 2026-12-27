export type Selection = { ids: Set<string>; anchor?: string };
type Row = { id: string };

export function selectRow(
  rows: Row[],
  previous: Selection,
  id: string,
  extendFrom?: string,
): Selection {
  if (extendFrom !== undefined) {
    const anchor = previous.anchor ?? extendFrom;
    const first = rows.findIndex((row) => row.id === anchor);
    const last = rows.findIndex((row) => row.id === id);
    if (first >= 0 && last >= 0) {
      const range = rows.slice(Math.min(first, last), Math.max(first, last) + 1);
      return { ids: new Set(range.map((row) => row.id)), anchor };
    }
  }
  const ids = new Set(previous.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id };
}

export type RowSelection = {
  ids: ReadonlySet<string>;
  count: number;
  total: number;
  toggle: (id: string, extendFrom?: string) => void;
  selectAll: (checked: boolean) => void;
};
