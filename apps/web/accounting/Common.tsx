import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, Copy as CopyIcon, Pencil, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { money, today, type Invoice, type ScreenProps } from "./books";
import { outstanding } from "./financialStatements";

export function UnfinishedDocuments({
  entries,
  go,
}: {
  entries: { key: string; label: string; route: ScreenProps["route"] }[];
  go: ScreenProps["go"];
}) {
  if (!entries.length) return null;
  return (
    <section
      aria-label="Unsaved changes"
      className="mb-4 overflow-hidden rounded-xl border border-border"
    >
      {entries.map(({ key, label, route }) => (
        <button
          key={key}
          className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13px] hover:bg-quiet not-first:border-t not-first:border-border"
          onClick={() => go(route)}
        >
          <Pencil size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{label}</span>
          <span className="ml-auto shrink-0 text-muted-foreground">Resume unsaved changes</span>
          <ArrowRight size={14} className="shrink-0" />
        </button>
      ))}
    </section>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <svg width="25" height="25" viewBox="0 0 28 28" aria-hidden="true">
        <rect x="1" y="1" width="26" height="26" rx="7" fill="#e84c19" />
        <path
          fill="#fff"
          d="M4 6.5 15 10l3-2.5h3.5L25 11l-4.5.4-1.5 5-6.5 5.5-1.1-4.4L7 14l6 1.3L6 11l7.5 1.3Z"
        />
        <circle cx="19.8" cy="9.4" r=".75" fill="#e84c19" />
      </svg>
      Raven
    </div>
  );
}
function openModal(node: HTMLDialogElement | null) {
  if (!node) return;
  node.showModal();
  node
    .querySelector<HTMLElement>(
      '[data-initial-focus], input:not([type="hidden"], [aria-hidden="true"], :disabled), textarea:enabled, button[role="combobox"]:enabled',
    )
    ?.focus();
  // Closing before React detaches the dialog restores focus to its opener.
  return () => node.close();
}

export function Modal({
  title,
  close,
  children,
  wide = false,
  split = false,
  descriptionId,
  role,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
  split?: boolean;
  descriptionId?: string;
  role?: "alertdialog";
}) {
  return (
    <dialog
      className={
        "max-h-[90dvh] w-[94%] overflow-y-auto rounded-2xl border border-border bg-popover p-5 text-foreground shadow-xl sm:p-6 " +
        (split ? "max-w-[1140px]" : wide ? "max-w-[570px]" : "max-w-[465px]")
      }
      aria-label={title}
      aria-describedby={descriptionId}
      aria-modal="true"
      role={role}
      ref={openModal}
      onClose={(e) => {
        if (e.target === e.currentTarget && !e.currentTarget.open) close();
      }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const b = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < b.left ||
            e.clientX > b.right ||
            e.clientY < b.top ||
            e.clientY > b.bottom
          )
            close();
        }
      }}
    >
      <header className="mb-5 flex items-center justify-between gap-3">
        <h2 className="text-[19px] font-semibold tracking-tight wrap-anywhere">{title}</h2>
        <Button aria-label="Close" variant="ghost-muted" size="icon" onClick={close}>
          <X />
        </Button>
      </header>
      {children}
    </dialog>
  );
}
type Confirmation = {
  title: string;
  description: ReactNode;
  action: string;
  destructive?: boolean;
  onConfirm: () => void;
};

export function useConfirmation() {
  const [pending, request] = useState<Confirmation>();
  const descriptionId = useId();
  const cancel = () => request(undefined);
  const dialog =
    pending &&
    createPortal(
      <Modal title={pending.title} close={cancel} descriptionId={descriptionId} role="alertdialog">
        <p
          id={descriptionId}
          className="text-sm leading-6 whitespace-pre-line text-muted-foreground wrap-anywhere"
        >
          {pending.description}
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button variant="outline" data-initial-focus onClick={cancel}>
            Cancel
          </Button>
          <Button
            variant={pending.destructive ? "destructive-outline" : "default"}
            onClick={(event) => {
              const owner = event.currentTarget.closest("dialog");
              if (!owner?.open) return;
              owner.close();
              cancel();
              pending.onConfirm();
            }}
          >
            {pending.action}
          </Button>
        </div>
      </Modal>,
      document.body,
    );
  return { request, dialog };
}

export function useCopy(value: string, title: string) {
  const [done, setDone] = useState(false);
  const [manual, setManual] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  const descriptionId = useId();
  const attempt = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      attempt.current++;
      window.clearTimeout(timer.current);
    },
    [],
  );
  async function copy() {
    const id = ++attempt.current;
    try {
      await navigator.clipboard.writeText(value);
      if (id !== attempt.current) return;
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1500);
    } catch {
      if (id !== attempt.current) return;
      setDone(false);
      setManual(value);
    }
  }
  const close = () => setManual(undefined);
  const dialog =
    manual !== undefined &&
    createPortal(
      <Modal title={title} close={close} descriptionId={descriptionId}>
        <p id={descriptionId} className="mb-3 text-sm leading-6 text-muted-foreground">
          Automatic copying is unavailable. Press Ctrl+C or ⌘C, or use your device’s Copy command.
        </p>
        <textarea
          ref={field}
          className={textBox + " max-h-[40dvh] resize-y"}
          aria-label={title}
          dir="auto"
          rows={6}
          readOnly
          value={manual}
          onFocus={(event) => event.currentTarget.select()}
        />
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => {
              field.current?.focus();
              field.current?.select();
            }}
          >
            Select all
          </Button>
          <Button onClick={close}>Done</Button>
        </div>
      </Modal>,
      document.body,
    );
  return { copy, done, dialog };
}

export function Copy({ value }: { value: string }) {
  const { copy, done, dialog } = useCopy(value, "Copy text");
  return (
    <>
      <Button size="sm" variant="outline" onClick={copy}>
        {done ? <Check /> : <CopyIcon />}
        {done ? "Copied" : "Copy"}
      </Button>
      {dialog}
    </>
  );
}
export function ErrorNote({ text }: { text: string }) {
  return text ? (
    <div
      role="alert"
      className="my-3 rounded-lg border border-red-100 bg-red-50 p-3 text-[13px] text-red-800"
    >
      {text}
    </div>
  ) : null;
}
export function status(d: Invoice) {
  if (d.status !== "issued") return d.status === "void" ? "Void" : "Draft";
  if (!outstanding(d)) return d.credited ? "Settled" : "Paid";
  if (d.dueDate < today()) return "Overdue";
  return d.paid || d.credited ? "Partial" : "Unpaid";
}
const colors = {
  Void: "bg-zinc-800 text-zinc-300",
  Draft: "bg-zinc-800 text-zinc-300",
  Paid: "bg-[#103025] text-[#67df9e]",
  Settled: "bg-[#103025] text-[#67df9e]",
  Overdue: "bg-[#381d20] text-[#ff8981]",
  Partial: "bg-[#152a45] text-[#85b8ff]",
  Unpaid: "bg-[#372b15] text-[#f5cc62]",
};
export function Badge({ doc }: { doc: Invoice }) {
  const label = status(doc);
  return (
    <span
      className={
        "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] leading-tight font-medium " +
        colors[label]
      }
    >
      <i className="size-1.5 rounded-full bg-current opacity-75" />
      {label}
    </span>
  );
}
export function Initial({ name }: { name: string }) {
  const colors = [
    "bg-[#172849] text-[#94b2ff]",
    "bg-[#153125] text-[#75d8a4]",
    "bg-[#3e241d] text-[#ffa786]",
    "bg-[#32223e] text-[#d8a0f8]",
  ];
  return (
    <span
      className={
        "grid size-8 shrink-0 place-items-center rounded-[10px] text-xs font-semibold " +
        colors[name.charCodeAt(0) % colors.length]
      }
    >
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => Array.from(part)[0])
        .join("")
        .toUpperCase()}
    </span>
  );
}
export function Amount({ value }: { value: number }) {
  return <span className="font-semibold tracking-[-.025em] tabular-nums">{money(value)}</span>;
}
export const labelClass = "grid min-w-0 gap-1.5 text-[13px] font-medium text-foreground";
export const textBox =
  "w-full rounded-lg border border-input bg-popover px-3 py-2 text-sm font-normal text-foreground shadow-xs/5";
export const heading = "text-[26px] leading-tight font-semibold tracking-[-.045em]";
export const panel = "rounded-2xl border border-border bg-popover shadow-[0_2px_4px_#16143204]";
