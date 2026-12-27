import { useEffect, useMemo, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { today, type ScreenProps } from "./books.ts";
import { dueRecurring, nextMonthlyDate } from "./recurring.ts";
import { RecurringSales } from "./RecurringSales";

export function RecurringRunner({ p, paused }: { p: ScreenProps; paused: boolean }) {
  const [day, setDay] = useState(today);
  const [failures, setFailures] = useState<Map<string, string>>(() => new Map());
  const { invoices } = p.books;
  const scheduled = useMemo(() => invoices.filter((x) => x.recurring), [invoices]);
  const due = dueRecurring(scheduled, day);
  const ready = due.find((x) => {
    const { anchorDate, nextDate } = x.recurring!;
    return nextMonthlyDate(anchorDate, nextDate) > day && !failures.has(x.id + nextDate);
  });
  const waiting = due.length;
  const save = useStableCallback(p.save);
  const id = ready?.id;
  const nextDate = ready?.recurring?.nextDate;
  useEffect(() => {
    if (!scheduled.length) return;
    const refresh = () => setDay(today());
    const clock = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(clock);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [scheduled.length]);
  useEffect(() => {
    if (!id || !nextDate || paused || p.busy) return;
    // Save one occurrence against the current revision. A new revision advances the queue.
    let timer: number;
    function attempt(source: string, date: string) {
      if (
        document.hidden ||
        document.querySelector("dialog[open], [role=dialog], [data-capture-review]") ||
        document.activeElement?.matches("input, textarea, [contenteditable=true]")
      ) {
        timer = window.setTimeout(() => attempt(source, date), 3000);
        return;
      }
      void save({ type: "generateRecurring", id: source, nextDate: date }).catch((e: unknown) => {
        setFailures((previous) =>
          new Map(previous).set(
            source + date,
            e instanceof Error ? e.message : "Could not create draft.",
          ),
        );
      });
    }
    timer = window.setTimeout(() => attempt(id, nextDate), 800);
    return () => window.clearTimeout(timer);
  }, [id, nextDate, p.busy, paused, save]);
  if (!waiting || ready || paused) return null;
  const first = due[0]!;
  return (
    <div className="rv-sync" role="status">
      <span>
        {waiting === 1
          ? "One monthly schedule needs review."
          : waiting + " monthly schedules need review."}{" "}
        {failures.get(first.id + first.recurring!.nextDate) ??
          "Review missed months before resuming."}
      </span>
      <RecurringSales p={p} />
    </div>
  );
}
