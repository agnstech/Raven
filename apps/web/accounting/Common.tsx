import { useState, type ReactNode } from "react";
import {
  Aperture,
  ArrowDownLeft,
  ArrowUpRight,
  Box,
  Check,
  Cloud,
  Copy,
  Diamond,
  Layers3,
  Leaf,
  Orbit,
  Package,
  Printer,
  Shapes,
  Sun,
  Triangle,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import type { Entry } from "@t3tools/client-runtime/accounting-demo";

export const brand = "Aara";
export const company = "Northstar Studio";

export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 34" width={size} height={size}>
      <path fill="#5845ed" d="M1 29 13 5Q17-2 21 5l13 25h-9l-8-16-8 16H2q-2 0-1-1" />
      <path fill="#9181ff" d="m13 30 11-21q3-5 6 0l9 19q1 2-1 2h-6l-5-11-6 11Z" />
      <path fill="#3627c8" d="m19 18 4-8 5 9-5 8Z" />
    </svg>
  );
}

export function Spark({ size = 24 }: { size?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" width={size} height={size}>
      {Array.from({ length: 8 }, (_, i) => (
        <ellipse
          key={i}
          cx="16"
          cy="8.5"
          rx="3.3"
          ry="7.8"
          transform={"rotate(" + i * 45 + " 16 16)"}
          fill={
            [
              "#5946ed",
              "#7659ff",
              "#947cff",
              "#a98cff",
              "#9573ff",
              "#7456fa",
              "#5845ed",
              "#4639d9",
            ][i]
          }
        />
      ))}
    </svg>
  );
}

export function IconButton({
  label,
  icon: Icon,
  onClick,
  small = false,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  small?: boolean;
}) {
  return (
    <Button
      variant="ghost-muted"
      size={small ? "icon-sm" : "icon"}
      aria-label={label}
      onClick={onClick}
    >
      <Icon className="size-4.5" />
    </Button>
  );
}

export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  return (
    <dialog
      className="w-[min(440px,94vw)] rounded-2xl border border-border p-5 text-foreground shadow-xl"
      aria-label={title}
      ref={(node) => {
        if (node && !node.open) {
          node.showModal();
          node.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
        }
      }}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          )
            close();
        }
      }}
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 className="truncate text-base font-semibold">{title}</h2>
        <IconButton icon={X} label="Close" onClick={close} />
      </div>
      {children}
    </dialog>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Select and copy the text", text);
    }
  }
  const Icon = copied ? Check : Copy;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={!text.trim()}
      onClick={() => void copy()}
      aria-label={copied ? "Copied" : "Copy text"}
    >
      <Icon />
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

const marks: Record<string, [LucideIcon, string]> = {
  Layers: [Layers3, "bg-[#e8e7ff] text-[#5b4aee]"],
  Linear: [Aperture, "bg-[#252535] text-white"],
  "Pixel Works": [Shapes, "bg-[#ffece1] text-[#ef713a]"],
  Brightside: [Sun, "bg-[#fff2cc] text-[#d58813]"],
  "Parcel Express": [Package, "bg-[#fff1e4] text-[#c66533]"],
  "Cloud Nine": [Cloud, "bg-[#e1f0ff] text-[#227be6]"],
  "Sage & Co.": [Leaf, "bg-[#e1f6ec] text-[#06835a]"],
  "Luma Print": [Printer, "bg-[#ffedeb] text-[#e45555]"],
  "Orbit Labs": [Orbit, "bg-[#e3f2ff] text-[#2e71e6]"],
  "Forma Design": [Diamond, "bg-[#fce6f0] text-[#da5082]"],
  "Arc Studio": [Triangle, "bg-[#242639] text-white"],
};
export function Merchant({ row }: { row: Entry }) {
  const [Icon, color] = marks[row.name] ?? [Box, "bg-[#edeff6] text-[#61667c]"];
  return (
    <span className={"grid size-8 shrink-0 place-items-center rounded-[10px] " + color}>
      <Icon size={17} />
    </span>
  );
}
export function Status({ row }: { row: Entry }) {
  return (
    <span
      className={
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium " +
        (row.status === "Overdue"
          ? "bg-[#fff1e5] text-[#b95118]"
          : row.status === "Paid"
            ? "bg-[#f1f2f6] text-[#606476]"
            : "bg-[#e9f8f1] text-gain")
      }
    >
      <span className="size-1.5 rounded-full bg-current" />
      {row.status}
    </span>
  );
}
export function Direction({ incoming }: { incoming: boolean }) {
  const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
  return (
    <span
      className={
        "inline-grid size-5 place-items-center rounded-md " +
        (incoming ? "bg-[#def6ed] text-gain" : "bg-[#ffede1] text-loss")
      }
    >
      <Icon size={14} />
    </span>
  );
}
