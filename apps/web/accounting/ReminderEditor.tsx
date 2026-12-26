import { ArrowLeft, ChevronDown, Mail, PencilLine } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  money,
  overdue,
  reminder,
  type Snapshot,
  type View,
} from "@t3tools/client-runtime/accounting-demo";
import { company, CopyButton, Merchant } from "./Common";

export function ReminderEditor({
  books,
  selected,
  drafts,
  edit,
  show,
}: {
  books: Snapshot;
  selected: string;
  drafts: Record<string, string>;
  edit: (id: string, value: string) => void;
  show: (view: View) => void;
}) {
  const row = books.due.find((record) => record.id === selected) ?? books.due[0];
  if (!row) return <Button onClick={() => show(overdue)}>Back to invoices</Button>;
  const message = drafts[row.id] ?? reminder(row);
  return (
    <div className="h-full overflow-y-auto rounded-[inherit] scrollbar-gutter-both bg-linear-to-b from-white to-quiet px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-2xl">
        <Button variant="ghost-muted" size="sm" onClick={() => show(overdue)}>
          <ArrowLeft />
          Back to invoices
        </Button>
        <div className="mt-5 mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">Payment reminder</h1>
          <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
            Draft · Not sent
          </span>
        </div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <label className="relative flex items-center gap-2 rounded-xl border border-border bg-white py-2 pr-3 pl-2 shadow-xs/5 hover:bg-quiet has-focus-visible:ring-2 has-focus-visible:ring-ring">
            <Merchant row={row} />
            <b className="font-semibold">{row.name}</b>
            <ChevronDown size={16} className="text-muted-foreground" />
            <select
              aria-label="Customer"
              className="absolute inset-0 size-full opacity-0"
              value={row.id}
              onChange={(e) => show({ ...overdue, reminderId: e.target.value })}
            >
              {books.due.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <div className="text-[13px] text-muted-foreground">
            Due {row.day} {row.month} ·{" "}
            <b className="font-semibold text-foreground">{money(row.amount)}</b>
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-white px-5 py-4 shadow-[0_4px_14px_#18174207]">
          <div className="flex items-center gap-2 border-b border-border pb-4 text-[13px] font-medium">
            <Mail size={17} className="text-muted-foreground" /> {row.id} · Payment reminder
          </div>
          <textarea
            key={row.id}
            className="my-4 block min-h-56 w-full resize-y rounded leading-6 [field-sizing:content]"
            aria-label="Reminder message"
            value={message}
            onChange={(e) => edit(row.id, e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <PencilLine size={15} />
              {message === reminder(row) ? "Edit the text above" : "Edited in this tab"}
            </span>
            <CopyButton text={message} />
          </div>
        </div>
        <p className="mt-4 text-center text-xs leading-5 text-muted-foreground">
          Copy the message to follow up from {company}. Edits clear on refresh.
        </p>
      </div>
    </div>
  );
}
