import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Pin, RotateCcw } from "lucide-react";
import { Button } from "~/components/ui/button";
import { PortalStep } from "./PortalStep";
import { columnWidth, maxWidth, minWidth, pinnedFirst, type Column } from "./registerViews";
import type { RowSelection } from "./registerSelection";

type ColumnProps = {
  columns: Column[];
  defaults: Column[];
  change: (columns: Column[]) => void;
};

export function ColumnDialog({
  columns,
  defaults,
  change,
  close,
}: ColumnProps & { close: () => void }) {
  const [draft, setDraft] = useState(columns);

  function edit(index: number, patch: Partial<Column>) {
    setDraft(
      pinnedFirst(draft.map((column, i) => (i === index ? { ...column, ...patch } : column))),
    );
  }

  function move(index: number, delta: number) {
    const next = draft.slice();
    const [column] = next.splice(index, 1);
    if (!column) return;
    next.splice(index + delta, 0, column);
    setDraft(next);
  }

  return (
    <PortalStep back="Close panel" title="Customize columns" close={close}>
      <p className="mb-3 text-[13px] text-muted-foreground">
        Pin columns to the left. Drag a header edge to resize or double-click to reset its width.
      </p>
      <div className="max-h-[52dvh] divide-y divide-border overflow-auto pr-1">
        {draft.map((column, index) => (
          <div key={column.id} className="flex items-center gap-1 py-1.5">
            <label className="flex flex-1 items-center gap-2.5 text-[13px]">
              <input
                type="checkbox"
                checked={!column.hidden}
                disabled={column.required}
                onChange={() => edit(index, { hidden: !column.hidden, pinned: false })}
              />
              {column.label}
            </label>
            <Button
              variant={column.pinned ? "secondary" : "ghost-muted"}
              size="icon-sm"
              aria-label={"Pin " + column.label}
              aria-pressed={!!column.pinned}
              title={column.pinned ? "Unpin" : "Pin to left"}
              onClick={() => edit(index, { pinned: !column.pinned, hidden: false })}
            >
              <Pin />
            </Button>
            {[-1, 1].map((delta) => {
              const neighbor = draft[index + delta];
              const direction = delta < 0 ? "up" : "down";
              return (
                <Button
                  key={delta}
                  variant="ghost-muted"
                  size="icon-sm"
                  title={"Move " + direction}
                  aria-label={"Move " + column.label + " " + direction}
                  disabled={!neighbor || !!neighbor.pinned !== !!column.pinned}
                  onClick={() => move(index, delta)}
                >
                  {delta < 0 ? <ArrowUp /> : <ArrowDown />}
                </Button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-5 flex items-center gap-2">
        <Button variant="ghost-muted" onClick={() => setDraft(defaults)}>
          <RotateCcw /> Reset
        </Button>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              change(draft);
              close();
            }}
          >
            Apply columns
          </Button>
        </div>
      </div>
    </PortalStep>
  );
}

function ResizeHandle({
  column,
  initial,
  resize,
}: {
  column: Column;
  initial: number;
  resize: (width: number) => void;
}) {
  const start = useRef(0);
  const widthAt = (x: number) => columnWidth(column.width + x - start.current);
  return (
    <span
      role="separator"
      aria-label={"Resize " + column.label}
      aria-orientation="vertical"
      aria-valuenow={column.width}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      tabIndex={0}
      aria-description="Drag or use left and right arrows to resize. Double-click or press Home to reset."
      className="absolute inset-y-0 right-0 grid w-2 cursor-col-resize touch-none place-items-center text-input select-none hover:text-primary focus-visible:text-primary active:text-primary"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") resize(columnWidth(column.width - 12));
        else if (event.key === "ArrowRight") resize(columnWidth(column.width + 12));
        else if (event.key === "Home") resize(initial);
        else return;
        event.preventDefault();
      }}
      onDoubleClick={() => resize(initial)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        start.current = event.clientX;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const delta = widthAt(event.clientX) - column.width;
        event.currentTarget.style.transform = "translateX(" + delta + "px)";
      }}
      onLostPointerCapture={(event) => {
        event.currentTarget.style.transform = "";
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(widthAt(event.clientX));
      }}
    >
      <span className="h-4 w-px bg-current" />
    </span>
  );
}

type TableProps<T> = ColumnProps & {
  label: string;
  rows: T[];
  selection: RowSelection;
  selected: string | undefined;
  rowLabel: (row: T) => string;
  activate: (row: T) => void;
  cell: (row: T, id: string) => ReactNode;
};

export function RegisterTable<T extends { id: string }>({
  label,
  rows,
  columns,
  defaults,
  change,
  selected,
  selection,
  rowLabel,
  activate,
  cell,
}: TableProps<T>) {
  const region = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState(0);
  useLayoutEffect(() => {
    const node = region.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSpace(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Leave room to scroll through the remaining fields when a side pane narrows the table.
  const checkboxWidth = 40;
  let offset = checkboxWidth;
  const visible: { column: Column; left: number | undefined }[] = [];
  for (const column of columns) {
    if (column.hidden) continue;
    const left = column.pinned && offset + column.width <= space - minWidth ? offset : undefined;
    visible.push({ column, left });
    offset += column.width;
  }

  return (
    <div
      className="max-h-[65dvh] min-w-0 overflow-auto rounded-xl border border-border bg-popover [scroll-padding-top:42px]"
      ref={region}
      role="region"
      aria-label={label}
      aria-description="Space selects a row. Shift and up or down extends the range. Control A selects all matches. Escape clears selection."
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.altKey || event.defaultPrevented) return;
        if (event.ctrlKey && event.key.toLowerCase() === "a") {
          event.preventDefault();
          if (!event.repeat) selection.selectAll(true);
        } else if (event.key === "Escape" && selection.count) {
          event.preventDefault();
          selection.selectAll(false);
        }
      }}
    >
      <table
        className="w-full table-fixed border-separate border-spacing-0 text-left text-[13px] tabular-nums"
        style={{ minWidth: offset }}
      >
        <colgroup>
          <col style={{ width: checkboxWidth }} />
          {visible.map(({ column }) => (
            <col key={column.id} style={{ width: column.width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th className="sticky top-0 left-0 z-[5] border-b border-input bg-quiet text-center">
              <input
                aria-label={"Select all " + selection.total + " matching documents"}
                type="checkbox"
                ref={(node) => {
                  if (node)
                    node.indeterminate = selection.count > 0 && selection.count < selection.total;
                }}
                checked={selection.count === selection.total}
                onChange={(event) => selection.selectAll(event.target.checked)}
              />
            </th>
            {visible.map(({ column, left }) => (
              <th
                key={column.id}
                scope="col"
                style={{ left }}
                className={
                  "sticky top-0 border-b border-input bg-quiet px-3 py-2.5 text-xs font-medium text-muted-foreground has-active:z-[4] " +
                  (left !== undefined ? "z-[3] " : "z-[2] ") +
                  (column.numeric ? "text-right" : "")
                }
              >
                <span
                  className={"flex items-center gap-1.5 " + (column.numeric ? "justify-end" : "")}
                >
                  {column.pinned && <Pin size={11} aria-label="Pinned" />}
                  <span className="wrap-anywhere">{column.label}</span>
                </span>
                <ResizeHandle
                  column={column}
                  initial={defaults.find((item) => item.id === column.id)?.width ?? column.width}
                  resize={(width) =>
                    change(
                      columns.map((item) => (item.id === column.id ? { ...item, width } : item)),
                    )
                  }
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={row.id}
              aria-current={row.id === selected || undefined}
              data-checked={selection.ids.has(row.id) || undefined}
              className="cursor-pointer bg-popover hover:bg-quiet data-checked:bg-[#1c302b] aria-current:bg-[#212d40] [&:last-child>td]:border-0"
              onClick={(event) => {
                if (
                  event.shiftKey ||
                  event.ctrlKey ||
                  (event.target instanceof Element && event.target.closest("[data-select]"))
                ) {
                  selection.toggle(row.id, event.shiftKey ? row.id : undefined);
                } else activate(row);
              }}
              onKeyDown={(event) => {
                if (event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
                if (event.key === " ") {
                  event.preventDefault();
                  if (!event.repeat) selection.toggle(row.id, event.shiftKey ? row.id : undefined);
                  return;
                }
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                const up = event.key === "ArrowUp";
                const next = rows[index + (up ? -1 : 1)];
                if (!next) return;
                const sibling = up
                  ? event.currentTarget.previousElementSibling
                  : event.currentTarget.nextElementSibling;
                const checkbox = event.target instanceof HTMLInputElement;
                sibling?.querySelector<HTMLElement>(checkbox ? "input" : "button")?.focus();
                if (event.shiftKey) selection.toggle(next.id, row.id);
                else if (selected && !checkbox) activate(next);
              }}
            >
              <td
                data-select
                className="sticky left-0 z-[1] border-b border-border bg-inherit text-center"
              >
                <input
                  type="checkbox"
                  aria-label={"Select " + rowLabel(row)}
                  checked={selection.ids.has(row.id)}
                  readOnly
                />
              </td>
              {visible.map(({ column, left }) => (
                <td
                  key={column.id}
                  className={
                    "border-b border-border bg-inherit px-3 py-2.5 wrap-anywhere " +
                    (left !== undefined ? "sticky z-[1] shadow-[1px_0_var(--color-border)] " : "") +
                    (column.numeric ? "text-right" : "")
                  }
                  style={{ left }}
                >
                  {column.required ? (
                    <button
                      className="block w-full text-left"
                      aria-label={(selected ? "Preview " : "Open ") + rowLabel(row)}
                    >
                      {cell(row, column.id)}
                    </button>
                  ) : (
                    cell(row, column.id)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
