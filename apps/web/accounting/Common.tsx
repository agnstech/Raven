import { useState, type ReactNode } from "react";
import { Check, Copy as CopyIcon, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { money, today, type Invoice } from "./books";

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
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <dialog
      className={
        "max-h-[90dvh] w-[94%] overflow-y-auto rounded-2xl border border-border bg-popover p-5 text-foreground shadow-xl sm:p-6 " +
        (wide ? "max-w-[570px]" : "max-w-[465px]")
      }
      aria-label={title}
      ref={(node) => {
        if (node && !node.open) {
          node.showModal();
          node.querySelector<HTMLInputElement>("input:not([type=hidden])")?.focus();
        }
      }}
      onCancel={(e) => {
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
        <h2 className="text-[19px] font-semibold tracking-tight">{title}</h2>
        <Button aria-label="Close" variant="ghost-muted" size="icon" onClick={close}>
          <X />
        </Button>
      </header>
      {children}
    </dialog>
  );
}
export function Copy({ value }: { value: string }) {
  const [done, set] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set(true);
          setTimeout(() => set(false), 1500);
        } catch {
          window.prompt("Copy text", value);
        }
      }}
    >
      {done ? <Check /> : <CopyIcon />}
      {done ? "Copied" : "Copy"}
    </Button>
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
  if (d.total === d.paid) return "Paid";
  if (d.dueDate < today()) return "Overdue";
  return d.paid ? "Partial" : "Unpaid";
}
const colors = {
  Void: "bg-zinc-800 text-zinc-300",
  Draft: "bg-zinc-800 text-zinc-300",
  Paid: "bg-[#103025] text-[#67df9e]",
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
  "w-full rounded-lg border border-input bg-popover px-3 py-2 text-sm font-normal text-foreground shadow-xs/5 focus:border-primary";
export const heading = "text-[26px] leading-tight font-semibold tracking-[-.045em]";
export const panel = "rounded-2xl border border-border bg-popover shadow-[0_2px_4px_#16143204]";
