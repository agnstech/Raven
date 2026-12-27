import { useState } from "react";
import { BookmarkPlus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { PortalStep } from "./PortalStep";
import { labelClass, useConfirmation } from "./Common";
import type { Filters, Layout, SavedView } from "./registerViews";

function summary(view: Filters & Layout) {
  return [
    view.filter,
    view.month || "All months",
    view.search && "“" + view.search + "”",
    view.columns.filter((column) => !column.hidden).length + " columns",
    view.preview && "Split preview",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function RegisterViewsDialog({
  current,
  views,
  update,
  apply,
  close,
}: {
  current: Filters & Layout;
  views: SavedView[];
  update: (views: SavedView[]) => void;
  apply: (view: SavedView) => void;
  close: () => void;
}) {
  const [name, setName] = useState("");
  const { dialog, request } = useConfirmation();
  const duplicate = views.some((item) => item.name.toLowerCase() === name.trim().toLowerCase());
  return (
    <PortalStep back="Close panel" title="Saved views" close={close}>
      {dialog}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim() || duplicate) return;
          update([...views, { ...current, name: name.trim() }]);
          close();
        }}
      >
        <label className={labelClass}>
          Save current view
          <Input
            nativeInput
            required
            maxLength={48}
            placeholder="View name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {duplicate && (
          <p className="mt-2 text-xs text-destructive-foreground">This name is already in use.</p>
        )}
        <p className="mt-2 text-xs leading-5 text-muted-foreground wrap-anywhere">
          {summary(current)}
        </p>
        <div className="mt-4 flex items-center justify-between gap-4">
          <span className="text-xs leading-5 text-muted-foreground">
            Saved on this device, including search text.
          </span>
          <Button type="submit" disabled={!name.trim() || duplicate}>
            <BookmarkPlus /> Save view
          </Button>
        </div>
      </form>
      {views.length > 0 && (
        <ul className="mt-5 max-h-[42dvh] divide-y divide-border overflow-auto border-t border-border">
          {views.map((view) => (
            <li key={view.name} className="flex items-center gap-1 py-2">
              <button
                className="grid min-w-0 flex-1 gap-1 rounded-lg p-2 text-left hover:bg-quiet"
                aria-label={"Apply " + view.name}
                onClick={() => {
                  apply(view);
                  close();
                }}
              >
                <bdi className="font-medium wrap-anywhere">{view.name}</bdi>
                <span className="text-xs text-muted-foreground wrap-anywhere">{summary(view)}</span>
              </button>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                title="Replace with current view"
                aria-label={"Update " + view.name}
                onClick={() =>
                  request({
                    title: "Update saved view?",
                    action: "Update view",
                    description: (
                      <>
                        Replace the filters and layout of <bdi>{view.name}</bdi> with the current
                        view?
                      </>
                    ),
                    onConfirm: () =>
                      update(
                        views.map((item) =>
                          item === view ? { ...current, name: view.name } : item,
                        ),
                      ),
                  })
                }
              >
                <RefreshCw />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                title="Delete view"
                aria-label={"Delete " + view.name}
                onClick={() =>
                  request({
                    title: "Delete saved view?",
                    action: "Delete view",
                    destructive: true,
                    description: (
                      <>
                        Remove <bdi>{view.name}</bdi> from this device? This leaves your documents
                        unchanged.
                      </>
                    ),
                    onConfirm: () => update(views.filter((item) => item !== view)),
                  })
                }
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </PortalStep>
  );
}
