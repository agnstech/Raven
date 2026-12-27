import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Modal, textBox } from "./Common";
import { money, today, type ScreenProps } from "./books";
import { reminder } from "./ageing";
import { dailyQueue, readReviewed } from "./followUp";

export function ReminderEditor({
  p,
  date,
  initial,
  close,
  next,
  title,
}: {
  p: ScreenProps;
  date: string;
  initial: string;
  close: () => void;
  next?: () => void;
  title: string;
}) {
  const [draft, edit] = useState(initial);
  const [error, fail] = useState("");
  const [working, setWorking] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function copy() {
    const controller = new AbortController();
    request.current = controller;
    setWorking(true);
    fail("");
    try {
      const id = p.books.company.id;
      const response = await fetch("/api/revision?companyId=" + encodeURIComponent(id), {
        headers: { "X-Aara": "1" },
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      });
      const latest = response.ok && (await response.json());
      if (controller.signal.aborted) return;
      if (latest?.companyId !== id || latest.revision !== p.books.revision || date !== today()) {
        fail("Couldn’t confirm current balances. Refresh the books before copying.");
        return;
      }
      try {
        await navigator.clipboard.writeText(draft);
        if (!controller.signal.aborted) (next ?? close)();
      } catch {
        fail("Clipboard unavailable. Select and copy the draft manually.");
      }
    } catch {
      fail("Couldn’t check current balances. Check your connection and retry.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <Modal wide title={title} close={close}>
      <textarea
        aria-label="Reminder draft"
        className={textBox}
        rows={11}
        value={draft}
        readOnly={working}
        onChange={(e) => edit(e.target.value)}
      />
      <small>Review before copying. Nothing is sent and drafts are never saved.</small>
      {error && <p role="alert">{error}</p>}
      <div className="ac-tools mt-3">
        {next && (
          <Button variant="outline" disabled={working} onClick={next}>
            Snooze until tomorrow
          </Button>
        )}
        <Button disabled={working || p.busy || !draft.trim()} onClick={copy}>
          {working ? "Checking…" : next ? "Copy & next" : "Copy"}
        </Button>
      </div>
    </Modal>
  );
}

export function FollowUps({ p, date }: { p: ScreenProps; date: string }) {
  const key = "raven.followUps." + JSON.stringify([p.books.company.id, p.member?.id ?? null]);
  function load() {
    try {
      return readReviewed(localStorage.getItem(key), date);
    } catch {
      return [];
    }
  }
  const [ids, setIds] = useState(load);
  const [open, show] = useState(false);
  const [temporary, warn] = useState(false);
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === key) setIds(readReviewed(e.newValue, date));
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, date]);
  const { pending, held } = useMemo(() => dailyQueue(p.books, date, ids), [p.books, date, ids]);
  const first = pending[0];
  function next() {
    if (!first || date !== today()) return;
    const updated = [...new Set([...load(), ...ids, first.party.id])];
    setIds(updated);
    try {
      localStorage.setItem(key, JSON.stringify({ date, ids: updated }));
    } catch {
      warn(true);
    }
    if (pending.length === 1) show(false);
  }
  return (
    <section className="age-card ac-row age-follow">
      <div>
        <h2>Today’s follow-ups · {pending.length} left</h2>
        <small>All overdue customers · Highest balance first · Progress on this device</small>
        {temporary && <p role="status">Progress lasts until you leave this page.</p>}
        {!!held && (
          <button className="ac-link" onClick={() => p.go({ page: "advances" })}>
            Review unapplied advances for {held} {held === 1 ? "customer" : "customers"} on hold
          </button>
        )}
      </div>
      {first && (
        <Button variant="outline" disabled={p.busy} onClick={() => show(true)}>
          Review drafts
        </Button>
      )}
      {first && open && (
        <ReminderEditor
          key={first.party.id}
          p={p}
          date={date}
          title={first.party.name + " · " + money(first.total) + " overdue"}
          initial={reminder(first, p.books.company.name, date, true)}
          next={next}
          close={() => show(false)}
        />
      )}
    </section>
  );
}
