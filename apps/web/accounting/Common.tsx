import { useState, type ReactNode } from "react";
import { Check, Copy as CopyIcon, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { money, today, type Invoice } from "./books";

export function Brand() {
  return (
    <div className="flex items-center gap-2.5 text-[24px] leading-none font-bold tracking-[-.06em]">
      <svg width="32" height="31" viewBox="0 0 44 38" aria-hidden="true">
        <path fill="#4f44db" d="M0 34 15 4Q18-1 21 4L36 34H26L18 17 10 34Z" />
        <path fill="#9a8aff" d="M15 34 26 11Q29 5 32 11L44 34H34L29 23 24 34Z" />
        <path fill="#282099" d="m22.5 18 5-10 4.8 10-4.9 10z" />
      </svg>
      Aara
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
        "max-h-[90dvh] w-[94%] overflow-y-auto rounded-2xl border border-border bg-white p-5 text-foreground shadow-xl sm:p-6 " +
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
  Void: "bg-zinc-100 text-zinc-600",
  Draft: "bg-slate-100 text-slate-600",
  Paid: "bg-emerald-50 text-emerald-800",
  Overdue: "bg-red-50 text-red-700",
  Partial: "bg-blue-50 text-blue-700",
  Unpaid: "bg-amber-50 text-amber-800",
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
    "bg-[#e7eeff] text-[#4258a2]",
    "bg-[#dff3ef] text-[#286c60]",
    "bg-[#ffecd8] text-[#a65d25]",
    "bg-[#f3e7ff] text-[#764a96]",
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
export const labelClass = "grid min-w-0 gap-1.5 text-[13px] font-medium text-[#444854]";
export const textBox =
  "w-full rounded-lg border border-input bg-white px-3 py-2 text-sm font-normal text-foreground shadow-xs/5 focus:border-primary";
export const heading = "text-[26px] leading-tight font-semibold tracking-[-.045em]";
export const panel = "rounded-2xl border border-[#e4e5ed] bg-white shadow-[0_2px_4px_#16143204]";
