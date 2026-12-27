import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MessagesSquare, MousePointer2, X } from "lucide-react";
import { ComposerControl } from "~/components/chat/ComposerControl";
import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { Route } from "./books";
import "./PickContext.css";

export type PagePick = { label: string; text: string };

const pages: Partial<Record<Route["page"], string>> = {
  home: "Overview",
  sales: "Sales invoices",
  purchases: "Purchase bills",
  invoice: "Invoice or bill",
  payments: "Payments",
  allocate: "Payment allocation",
  daybook: "Day book",
  ageing: "Outstanding balances",
  reports: "Financial reports",
  ledger: "General ledger",
  contacts: "Contacts",
  party: "Contact",
  inventory: "Inventory",
  notes: "Credit and debit notes",
  quotations: "Quotations",
  orders: "Purchase orders",
  vouchers: "Vouchers",
  banking: "Bank reconciliation",
  gst: "GST review",
  gstrmatch: "GSTR-2B matching",
  audit: "Audit",
};
const items = [
  "tr:has(> td)",
  ".metric",
  "button.gm-row",
  ".gm-buckets button",
  "summary.day-columns",
  ".al-totals > div",
  ".balances .big",
  ".party-strip",
  ".next-due",
  "button.tx-row",
  "button.grid.group",
  "button:has(> span.text-base.font-semibold)",
  ".bl-payment",
  ".bl-summary > div",
  ".ac-profile > div:has(strong)",
  ".age-summary .ac-row > div",
  ".gst-summary .ac-row:has(strong)",
  "dl > div:has(> dd)",
].join(",");
const excluded =
  "input,textarea,select,option,[contenteditable],[role=textbox],[role=combobox],dialog,[role=dialog],script,style,svg,[hidden],[inert],[aria-hidden=true],.sr-only,[data-private],.bl-payment > button";
const limit = 320;

function visibleText(node: Text, range?: Range) {
  const parent = node.parentElement;
  if (!parent || parent.closest(excluded) || (range && !range.intersectsNode(node))) return "";
  const start = range?.startContainer === node ? range.startOffset : 0;
  const end = range?.endContainer === node ? range.endOffset : node.length;
  if (end <= start || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
    return "";
  // Skip clipped, covered and off-screen runs, including truncated names and hidden columns.
  const run = document.createRange();
  run.setStart(node, start);
  run.setEnd(node, end);
  const boxes = Array.from(run.getClientRects());
  if (
    !boxes.length ||
    !boxes.every((box) => {
      const y = box.top + box.height / 2;
      const inset = Math.min(2, box.width / 2);
      return (
        box.width > 0 &&
        box.height > 0 &&
        parent.contains(document.elementFromPoint(box.left + inset, y)) &&
        parent.contains(document.elementFromPoint(box.right - inset, y))
      );
    })
  )
    return "";
  return node
    .substringData(start, Math.min(end - start, limit + 1))
    .replace(/\s+/g, " ")
    .trim();
}

function textIn(item: Element, range?: Range) {
  const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node && text.length <= limit; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue;
    const part = visibleText(node, range);
    if (part) text += (text ? " " : "") + part;
  }
  return text;
}

function excerpt(item: Element, range?: Range) {
  let text = "";
  const headers =
    !range && item instanceof HTMLTableRowElement
      ? item.closest("table")?.tHead?.rows[0]?.cells
      : undefined;
  if (headers && item instanceof HTMLTableRowElement && headers.length === item.cells.length) {
    for (const cell of item.cells) {
      const value = textIn(cell);
      if (!value) continue;
      const column = textIn(headers[cell.cellIndex]!);
      text += (text ? " · " : "") + (column ? column + " " : "") + value;
      if (text.length > limit) break;
    }
  } else text = textIn(item, range);
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
}

function target(pane: Element, node: EventTarget | null) {
  if (!(node instanceof Element) || !pane.contains(node) || node.closest(excluded)) return null;
  return node.closest(items);
}

export function pageSelection(pane: Element) {
  const selection = document.getSelection();
  if (
    !selection ||
    selection.isCollapsed ||
    selection.rangeCount !== 1 ||
    document.querySelector("dialog[open]")
  )
    return;
  const range = selection.getRangeAt(0);
  const common = range.commonAncestorContainer;
  const root = common instanceof Element ? common : common.parentElement;
  if (!root || !pane.contains(root) || root.closest(excluded)) return;
  const item =
    target(pane, root) ??
    root.closest("p,span,h1,h2,h3,h4,li,small,b,strong,dt,dd,th") ??
    (common instanceof Text ? root : null);
  if (!item || !pane.contains(item)) return;
  const text = excerpt(item, range);
  if (!text) return;
  const box = range.getBoundingClientRect();
  return {
    text,
    left: Math.max(6, Math.min(box.left, window.innerWidth - 114)),
    top: box.top > 44 ? box.top - 40 : box.bottom + 6,
  };
}

export function listenForPick(
  pane: Element,
  done: (text?: string) => void,
  setHint: (hint: string) => void,
  dismiss: () => void,
) {
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  pane.setAttribute("data-picking", "");
  let current: Element | null = null;
  function mark(next: Element | null) {
    current?.removeAttribute("data-pick-target");
    current = next;
    current?.setAttribute("data-pick-target", "");
  }
  function choose(item: Element | null) {
    const text = item && pane.contains(item) && excerpt(item);
    if (text) done(text);
    else setHint("Choose a visible figure, card or row.");
  }
  function block(e: Event) {
    e.preventDefault();
    e.stopPropagation();
  }
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (pane.contains(e.target as Node)) block(e);
      else if (e.target instanceof Element && !e.target.closest(".pick-toggle, .pick-bar"))
        dismiss();
    },
    options,
  );
  pane.addEventListener(
    "pointerover",
    (e) => {
      mark(target(pane, e.target));
      setHint("");
    },
    options,
  );
  pane.addEventListener("pointerleave", () => mark(null), { signal: events.signal });
  document.addEventListener(
    "click",
    (e) => {
      if (!pane.contains(e.target as Node)) return;
      block(e);
      choose(target(pane, e.target));
    },
    options,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        block(e);
        done();
      } else if (e.key === "Tab") {
        dismiss();
      } else if (e.key === "Enter" || e.key === " ") {
        if (!current && e.target instanceof Element && e.target.closest(".pick-bar")) return;
        block(e);
        choose(current);
      } else if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        block(e);
        const choices = Array.from(pane.querySelectorAll(items));
        const viewport = pane.getBoundingClientRect();
        const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
        let index = current ? choices.indexOf(current) : step === 1 ? -1 : 0;
        for (let i = 0; i < choices.length; i++) {
          index = (index + step + choices.length) % choices.length;
          const item = choices[index]!;
          const box = item.getBoundingClientRect();
          if (box.bottom < viewport.top || box.top > viewport.bottom) continue;
          const text = excerpt(item);
          if (text) {
            mark(item);
            setHint(text);
            return;
          }
        }
        setHint("Scroll to a figure, card or row.");
      }
    },
    options,
  );
  return () => {
    events.abort();
    mark(null);
    pane.removeAttribute("data-picking");
  };
}

type Props = {
  page: Route["page"];
  onPickingChange: ((picking: boolean) => void) | undefined;
  start: () => void;
  finish: (item?: PagePick) => void;
};

export function PickContext({ page, onPickingChange, start, finish }: Props) {
  const label = pages[page];
  const button = useRef<HTMLButtonElement>(null);
  const [desk, setDesk] = useState<Element>();
  const [selection, setSelection] = useState<ReturnType<typeof pageSelection>>();
  const [hint, setHint] = useState("");
  const done = useStableCallback((text?: string) => {
    setDesk(undefined);
    setSelection(undefined);
    if (text) document.getSelection()?.removeAllRanges();
    const example =
      page === "gstrmatch" &&
      button.current?.closest(".workspace")?.querySelector(".book-pane [data-example]");
    finish(
      label && text ? { label: example ? label + " (synthetic example)" : label, text } : undefined,
    );
  });

  useLayoutEffect(() => {
    const pane = button.current?.closest(".workspace")?.querySelector("main.book-pane");
    if (!label || !pane) return;
    if (!desk) {
      const events = new AbortController();
      const options = { capture: true, signal: events.signal };
      const clear = () => setSelection(undefined);
      document.addEventListener(
        "selectionchange",
        () => setSelection(pageSelection(pane)),
        options,
      );
      document.addEventListener("scroll", clear, options);
      window.addEventListener("resize", clear, options);
      document.addEventListener(
        "keydown",
        (e) => {
          if (e.key === "Escape") clear();
        },
        options,
      );
      return () => events.abort();
    }

    onPickingChange?.(true);
    const dispose = listenForPick(pane, done, setHint, () => setDesk(undefined));
    return () => {
      dispose();
      onPickingChange?.(false);
    };
  }, [desk, done, label, onPickingChange]);

  if (!label) return null;
  return (
    <>
      <ComposerControl
        className="rt-plus pick-toggle"
        ref={button}
        aria-pressed={!!desk}
        aria-label="Pick from page"
        title={desk ? "Cancel picking (Esc)" : "Pick a figure, card or row from this page"}
        onClick={(e) => {
          if (desk) return done();
          const host = e.currentTarget.closest(".workspace")?.querySelector(".desk");
          if (!host) return;
          start();
          setHint("");
          setSelection(undefined);
          setDesk(host);
        }}
      >
        <MousePointer2 />
      </ComposerControl>
      {desk &&
        createPortal(
          <div className="pick-bar flex items-center gap-2 border-t border-border bg-quiet px-3 py-2 text-xs">
            <MousePointer2 size={15} />
            <span role="status" className="min-w-0 flex-1 truncate" dir="auto">
              {hint || "Pick a figure, card or row. Use arrows and Enter, or Esc to cancel."}
            </span>
            <Button size="compact" variant="outline" autoFocus onClick={() => done()}>
              Cancel
            </Button>
          </div>,
          desk,
        )}
      {selection &&
        createPortal(
          <div
            className="fixed z-30 rounded-lg shadow-lg"
            style={{ top: selection.top, left: selection.left }}
          >
            <Button
              size="sm"
              variant="secondary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => done(selection.text)}
            >
              <MessagesSquare />
              Ask Chat
            </Button>
          </div>,
          document.body,
        )}
    </>
  );
}

export function PickPreview({ pick, remove }: { pick: PagePick; remove: () => void }) {
  return (
    <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg bg-quiet p-2 text-xs">
      <MousePointer2 size={14} />
      <div className="min-w-0 flex-1" role="status">
        <strong>{pick.label}</strong>
        <p
          className="mt-1 max-h-20 overflow-auto text-muted-foreground [overflow-wrap:anywhere]"
          dir="auto"
        >
          {pick.text}
        </p>
      </div>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Remove page selection"
        onClick={remove}
      >
        <X />
      </Button>
    </div>
  );
}
