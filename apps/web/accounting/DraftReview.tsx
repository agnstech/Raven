import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Copy, Modal } from "./Common";
import type { Books, ScreenProps } from "./books";
import { available, type Candidate } from "./draftRecovery";
import { connectRecovery, type DraftConflict } from "./draftStore";
import { rateText } from "./inventory";

const labels = {
  reference: "Reference",
  date: "Date",
  dueDate: "Due date",
  validUntil: "Valid until",
  expectedDate: "Expected date",
  paymentDays: "Payment days",
  taxMode: "GST treatment",
  placeOfSupply: "Place of supply",
  shipTo: "Ship to",
  notes: "Notes",
  terms: "Terms",
  title: "Title",
  layout: "Layout",
  accent: "Accent",
  font: "Font",
  spacing: "Spacing",
  heading: "Heading",
  rules: "Rules",
  showTax: "Show tax",
  footer: "Footer",
  upiId: "UPI ID",
  bankDetails: "Bank details",
  extra: "Extra details",
  logo: "Logo",
};

type Row = {
  itemId?: string;
  description: string;
  hsn?: string;
  unit?: string;
  quantity: number | string;
  rate: number | string;
  taxBps?: number;
  tax?: string;
  gst?: string;
};

function describe(value: unknown, books: Books, skus: Map<string, string>) {
  const lines = new Map<string, string>();
  if (!value || typeof value !== "object") {
    lines.set("Status", "Deleted");
    return lines;
  }
  const fields = value as Record<string, unknown>;
  if (fields.status && fields.status !== "draft") lines.set("Status", String(fields.status));
  if (fields.partyId) {
    const party = books.parties.find((p) => p.id === fields.partyId);
    lines.set("Contact", party?.name ?? "Unavailable");
  }
  for (const [name, label] of Object.entries(labels)) {
    const data = fields[name];
    if (data !== "" && data != null) lines.set(label, String(data));
  }
  const rows = (fields.items ?? fields.rows ?? []) as Row[];
  for (const [i, row] of rows.entries()) {
    const rate = typeof row.rate === "number" ? rateText(row.rate) : row.rate;
    const tax =
      fields.taxMode === "none"
        ? 0
        : typeof row.taxBps === "number"
          ? row.taxBps / 100
          : row.tax || row.gst || 0;
    const detail = [
      row.itemId && (skus.get(row.itemId) || "Stock unavailable"),
      row.hsn && "HSN/SAC " + row.hsn,
      [row.quantity, row.unit].filter(Boolean).join(" ") + " × ₹" + rate,
      "GST " + tax + "%",
    ]
      .filter(Boolean)
      .join(" · ");
    lines.set("Line " + (i + 1), row.description + "\n" + detail);
  }
  return lines;
}

export function DraftReview({
  books,
  conflicts,
  cancel,
  apply,
}: {
  books: Books;
  conflicts: DraftConflict[];
  cancel: () => void;
  apply: (choices: boolean[]) => void;
}) {
  const [choices, setChoices] = useState<boolean[]>([]);
  const conflict = conflicts[choices.length]!;
  const skus = new Map(books.stockItems.map((item) => [item.id, item.sku]));
  const mine = describe(conflict.local, books, skus);
  const latest = describe(conflict.latest, books, skus);
  const keys = [...new Set([...mine.keys(), ...latest.keys()])];
  const differences = keys.filter((key) => mine.get(key) !== latest.get(key));
  const visible = differences.length && conflict.canKeep ? differences : keys;
  const copy = Array.from(
    mine,
    ([label, value]) => label + " · " + (label === "Logo" ? "Included" : value),
  ).join("\n");
  function choose(keep: boolean) {
    const next = [...choices, keep];
    if (next.length === conflicts.length) apply(next);
    else setChoices(next);
  }
  return (
    <Modal key={choices.length} wide title="Changes to the same draft" close={cancel}>
      <p className="text-sm font-semibold wrap-anywhere">
        {conflicts.length > 1 && `${choices.length + 1} of ${conflicts.length} · `}
        {conflict.title}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        {conflict.canKeep
          ? "Keeping your version leaves it unsaved. Saving it later replaces the other edits. Discard your edits to use the saved version."
          : "This draft was deleted or is no longer editable. Copy your edits before discarding them."}
      </p>
      {differences.length > 0 && conflict.canKeep && (
        <p className="mt-2 text-xs text-muted-foreground">
          Only differences shown. Copy includes all your text.
        </p>
      )}
      <div className="my-4 grid gap-3 sm:grid-cols-2">
        {(
          [
            ["Your unsaved edits", mine],
            ["Latest saved version", latest],
          ] as const
        ).map(([label, text], index) => (
          <div key={label} className="min-w-0 rounded-lg border border-border p-3">
            <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-1 text-xs font-semibold">
              {label}
              {index === 0 && <Copy value={copy} />}
            </div>
            <div className="max-h-[35dvh] overflow-auto text-[13px] leading-5 whitespace-pre-wrap wrap-anywhere">
              {visible.map((field) => (
                <div key={field} className="mb-2">
                  <div className="text-xs text-muted-foreground">{field}</div>
                  {field === "Logo" && text.get(field) ? (
                    <img className="max-h-20 max-w-full" alt="Invoice logo" src={text.get(field)} />
                  ) : (
                    (text.get(field) ?? "—")
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" data-initial-focus onClick={cancel}>
          Cancel refresh
        </Button>
        <Button variant="destructive-outline" onClick={() => choose(false)}>
          Discard my edits
        </Button>
        {conflict.canKeep && <Button onClick={() => choose(true)}>Keep my edits</Button>}
      </div>
    </Modal>
  );
}

export function DraftRecovery({ p, stale = false }: { p: ScreenProps; stale?: boolean }) {
  const session = useRef<ReturnType<typeof connectRecovery> | undefined>(undefined);
  const [entries, setEntries] = useState<Candidate[]>([]);
  const [failed, fail] = useState(false);
  const [selected, select] = useState<Candidate>();
  const [error, setError] = useState("");
  const { books, member, route } = p;
  const connect = useEffectEvent(() => connectRecovery(p, setEntries, () => fail(true)));
  useLayoutEffect(() => {
    if (member?.role === "viewer") return;
    const connection = connect();
    session.current = connection;
    return () => {
      connection.stop();
      session.current = undefined;
    };
  }, [member?.role]);
  useLayoutEffect(() => session.current?.revision(books.revision), [books.revision]);
  if (!entries.length && !failed) return null;
  const editing =
    route.page === "compose" ||
    ((route.page === "orders" || route.page === "quotations") && route.create);
  const s = selected?.snapshot;
  const canResume = !stale && s && available(s, books);
  const summary = s
    ? Array.from(
        describe(s.value, books, new Map(books.stockItems.map((item) => [item.id, item.sku]))),
        ([name, value]) => name + " · " + value,
      ).join("\n")
    : "";
  function close() {
    select(undefined);
    setError("");
  }
  function decide(resume: boolean) {
    if (!selected || !s) return;
    if (!session.current?.decide(selected, books, resume)) {
      setError(
        "The draft changed or is open in this tab. Check your edits and reload before trying again.",
      );
      return;
    }
    setEntries(entries.filter((entry) => entry !== selected));
    close();
    if (resume) p.go(s.route);
  }
  return (
    <aside
      className="mb-3 max-h-[30dvh] overflow-auto space-y-2 rounded-lg border border-border p-3 text-sm print:hidden"
      aria-label="Draft recovery"
    >
      {failed && (
        <p role="alert">
          Some drafts could not be recovered or backed up on this PC. Save your work before leaving.
        </p>
      )}
      {entries.length > 0 && <p>Unsaved work on this PC · Retained for 7 days</p>}
      {entries.map((entry) => {
        const { route, label, saved } = entry.snapshot;
        const title =
          route.page === "compose"
            ? route.kind === "sale"
              ? "Sales invoice"
              : "Purchase bill"
            : route.page === "orders"
              ? "Purchase order"
              : "Quotation";
        return (
          <div
            key={entry.snapshot.collection + entry.snapshot.key}
            className="flex items-center justify-between gap-2"
          >
            <span className="min-w-0 truncate">
              {title} · {new Date(saved).toLocaleString()} {label !== title && " · " + label}
            </span>
            <Button variant="outline" disabled={p.busy} onClick={() => select(entry)}>
              Review draft
            </Button>
          </div>
        );
      })}
      {s && (
        <Modal title="Recover unsaved work" close={close}>
          <p className="text-sm">
            {stale
              ? "Refresh the books before resuming this draft."
              : !canResume
                ? "The books or original document changed. Copy these details and check saved entries before re-entering anything."
                : editing
                  ? "Leave the current editor before resuming this draft."
                  : "Resume to edit this draft. Nothing will be posted automatically."}
          </p>
          <div className="my-3 max-h-[40dvh] overflow-auto whitespace-pre-wrap wrap-anywhere text-sm">
            {summary}
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Copy value={summary} />
            <Button variant="outline" onClick={close}>
              Later
            </Button>
            <Button variant="destructive-outline" disabled={p.busy} onClick={() => decide(false)}>
              Discard draft
            </Button>
            {canResume && (
              <Button disabled={p.busy || !!editing} onClick={() => decide(true)}>
                Resume draft
              </Button>
            )}
          </div>
        </Modal>
      )}
    </aside>
  );
}
