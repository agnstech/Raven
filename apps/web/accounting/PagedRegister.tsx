import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

const pageSize = 50;

function registerPage<T>(rows: readonly T[], page: number) {
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.max(1, Math.min(page, pages));
  const start = (current - 1) * pageSize;
  const visible = rows.slice(start, start + pageSize);
  return { pages, current, start, end: start + visible.length, visible };
}

export function PagedRegister<T>({
  label,
  rows,
  children,
}: {
  label: string;
  rows: readonly T[];
  children: (visible: T[]) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  const register = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { pages, current, start, end, visible } = registerPage(rows, page);
  // A reversal can remove the last match on a page. Stay on the surviving page if rows return.
  if (current !== page) setPage(current);

  useLayoutEffect(() => {
    // Keep the same focused input when jumping with Enter or stepping past an unsubmitted edit.
    if (input.current) input.current.value = String(current);
  }, [current]);

  function changePage(next: number) {
    if (!Number.isInteger(next) || next < 1 || next > pages) return;
    setPage(next);
    register.current?.scrollIntoView({ block: "start" });
  }

  if (!rows.length) return null;
  return (
    <div ref={register} className="min-w-0">
      {pages > 1 && (
        <nav
          aria-label={label}
          className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-popover px-2 py-2 text-xs tabular-nums @sm:px-3"
        >
          <small role="status" aria-atomic="true">
            {start + 1}–{end} of {rows.length}
          </small>
          <div className="flex gap-2 @xl:ml-auto">
            <Button
              variant="outline"
              size="compact"
              aria-label="Previous"
              aria-disabled={current === 1}
              onClick={() => changePage(current - 1)}
            >
              <span className="@max-sm:hidden">Previous</span>
              <span className="@sm:hidden">
                <ChevronLeft aria-hidden />
              </span>
            </Button>
            <Button
              variant="outline"
              size="compact"
              aria-label="Next"
              aria-disabled={current === pages}
              onClick={() => changePage(current + 1)}
            >
              <span className="@max-sm:hidden">Next</span>
              <span className="@sm:hidden">
                <ChevronRight aria-hidden />
              </span>
            </Button>
          </div>
          <form
            className="flex items-center justify-between gap-2 @max-xl:w-full"
            onSubmit={(event) => {
              event.preventDefault();
              if (input.current) changePage(input.current.valueAsNumber);
            }}
          >
            <label className="flex items-center gap-2">
              Page
              <span className="w-16">
                <Input
                  ref={input}
                  nativeInput
                  size="compact"
                  type="number"
                  inputMode="numeric"
                  name="page"
                  min={1}
                  max={pages}
                  defaultValue={current}
                  required
                />
              </span>
              of {pages}
            </label>
            <Button type="submit" variant="outline" size="compact">
              Go
            </Button>
          </form>
        </nav>
      )}
      {children(visible)}
    </div>
  );
}
