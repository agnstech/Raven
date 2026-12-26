import { type ComponentProps, useLayoutEffect, useRef, useState } from "react";
import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";

import {
  ArrowLeft,
  Building2,
  CircleHelp,
  ListFilter,
  Monitor,
  PanelLeft,
  Pencil,
  Search,
  Settings,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import {
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
} from "~/components/threadSidebarWidth";
import { useNowMinute } from "~/hooks/useNowMinute";
import { Brand } from "./Common";
import type { Conversations, Thread } from "./conversations";
import { ProviderMark } from "./ModelMenu";
import "./ChatSidebar.css";

interface Props {
  chats: Conversations;
  company: string;
  backLabel: string;
  mobile: boolean;
  registerSearch: (node: HTMLInputElement | null) => void;
  closeDrawer: () => void;
  toggle: () => void;
  overview: () => void;
  back: () => void;
  switchCompany: () => void;
  settings: () => void;
  help: () => void;
}

function Utility({ tip, ...button }: ComponentProps<"button"> & { tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<button {...button} />} />
      <TooltipPopup describesTrigger={false} className="border-border text-foreground">
        {tip}
      </TooltipPopup>
    </Tooltip>
  );
}

const widthKey = "raven.threadSidebarWidth";
function savedWidth() {
  try {
    const width = Number(localStorage.getItem(widthKey));
    return resolveInitialThreadSidebarWidth(Number.isFinite(width) && width > 0 ? width : null);
  } catch {
    return resolveInitialThreadSidebarWidth(null);
  }
}

function ThreadTime({ timestamp }: { timestamp: number }) {
  const minute = useNowMinute();
  const date = new Date(timestamp);
  const elapsed = Math.floor((Date.parse(minute + ":00.000Z") - timestamp) / 60000);
  if (!Number.isFinite(date.getTime())) return null;
  return (
    <time dateTime={date.toISOString()} aria-label={date.toLocaleString()}>
      {elapsed < 1
        ? "now"
        : elapsed < 60
          ? elapsed + "m"
          : elapsed < 1440
            ? Math.floor(elapsed / 60) + "h"
            : Math.floor(elapsed / 1440) + "d"}
    </time>
  );
}

function selectName(node: HTMLInputElement | null) {
  node?.select();
}

function ThreadCard({
  thread,
  preview,
  chats,
  company,
  select,
  highlighted,
}: {
  thread: Thread;
  preview: string;
  chats: Conversations;
  company: string;
  select: () => void;
  highlighted: boolean;
}) {
  const last = thread.turns.at(-1);
  const provider = last?.provider ?? thread.choice.provider;
  const kind = typeof provider === "string" && provider.startsWith("codex") ? "codex" : provider;
  const [editing, edit] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const current = chats.current.id === thread.id;
  useLayoutEffect(() => {
    if (highlighted || current) row.current?.scrollIntoView({ block: "nearest" });
  }, [current, highlighted]);
  function rename(value: string) {
    const title = value.trim();
    if (title && title !== thread.title) chats.change((t) => ({ ...t, title }), thread.id);
    edit(false);
  }
  return (
    <li data-thread-item={thread.id} className="rc-item" data-draft={!last || undefined}>
      <button
        ref={row}
        id={"thread-" + thread.id}
        data-sidebar-row={thread.id}
        data-highlighted={highlighted || undefined}
        className="rt-thread"
        aria-current={current ? "page" : undefined}
        aria-label={"Open " + preview}
        aria-description={last?.via}
        onClick={select}
        onDoubleClick={() => edit(true)}
        onKeyDown={(event) => {
          if (event.key === "F2") edit(true);
        }}
      >
        <span className="rc-project">
          {!last && <SquarePen className="text-ring" size={12} />}
          <Building2 size={14} />
          <span className="truncate" dir="auto">
            {company}
          </span>
          {last?.error ? (
            <span className="text-destructive">Failed</span>
          ) : (
            last?.createdAt && <ThreadTime timestamp={last.createdAt} />
          )}
        </span>
        <span className="rc-title truncate" dir="auto">
          {preview}
        </span>
        {last && (
          <span className="rc-meta">
            <Monitor size={14} />
            This PC
            {(kind === "codex" || kind === "claude" || kind === "ollama" || kind === "browser") && (
              <ProviderMark kind={kind} />
            )}
          </span>
        )}
      </button>
      {editing && (
        <input
          ref={selectName}
          className="rc-rename"
          aria-label="Thread name"
          defaultValue={thread.title}
          maxLength={80}
          onBlur={(event) => rename(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.stopPropagation();
              event.currentTarget.value = thread.title;
              row.current?.focus();
            }
            if (event.key === "Enter") row.current?.focus();
          }}
        />
      )}
      <span className="rc-tools">
        <button aria-label={"Rename " + preview} aria-keyshortcuts="F2" onClick={() => edit(true)}>
          <Pencil size={13} />
        </button>
        <button aria-label={"Delete " + preview} onClick={() => chats.remove(thread.id)}>
          <Trash2 size={13} />
        </button>
      </span>
    </li>
  );
}

// T3's fixed search header, default card layout and utility footer, scoped to one company.
export default function ChatSidebar(props: Props) {
  const { chats, company, mobile } = props;
  const [width, setWidth] = useState(savedWidth);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const q = query.trim().toLowerCase();
  const matches = chats.threads.flatMap((thread) => {
    const preview =
      !thread.turns.length && thread.title === "New thread"
        ? chats.getDraft(thread.id).trim().slice(0, 80)
        : thread.title;
    if (!preview) return [];
    if (
      q &&
      !preview.toLowerCase().includes(q) &&
      !thread.turns.some(
        (turn) =>
          turn.question.toLowerCase().includes(q) || turn.answer.text.toLowerCase().includes(q),
      )
    )
      return [];
    return [{ thread, preview }];
  });
  const active = Math.min(index, matches.length - 1);
  function search(value: string) {
    setQuery(value);
    setIndex(0);
  }
  function open(thread?: Thread) {
    if (thread) chats.select(thread.id);
    else chats.create();
    search("");
    props.closeDrawer();
  }
  const min = resolveThreadSidebarMinimumWidth(0, 16);
  function resize(value: number) {
    setWidth(
      clampThreadSidebarWidth(value, min, resolveThreadSidebarMaximumWidth(window.innerWidth)),
    );
  }
  function saveWidth(value: number) {
    try {
      localStorage.setItem(widthKey, String(value));
    } catch {
      // The sidebar remains resizable when preference storage is full.
    }
  }
  function resetWidth() {
    const value = resolveInitialThreadSidebarWidth(null);
    resize(value);
    saveWidth(value);
  }
  return (
    <aside
      className="rt-sidebar"
      data-slot="sidebar-inner"
      aria-label="Navigation"
      style={mobile ? undefined : { width }}
    >
      <div className="rc-head">
        <Utility
          tip="Collapse sidebar (Ctrl+B)"
          aria-label="Collapse sidebar"
          onClick={props.toggle}
        >
          <PanelLeft size={16} />
        </Utility>
        <Utility className="rc-home" aria-label="Overview" tip="Overview" onClick={props.overview}>
          <Brand />
        </Utility>
      </div>
      <div className="rc-search">
        <div className="rc-input">
          <Search size={16} />
          <input
            ref={props.registerSearch}
            type="search"
            dir="auto"
            placeholder="Search"
            aria-label="Search threads"
            aria-controls="thread-results"
            aria-activedescendant={
              q && matches[active] ? "thread-" + matches[active].thread.id : undefined
            }
            value={query}
            onChange={(event) => search(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                event.preventDefault();
                search("");
              }
              if (!q || !matches.length) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setIndex(
                  (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length,
                );
              }
              if (event.key === "Enter" && matches[active]) open(matches[active].thread);
            }}
          />
          {query && (
            <button
              aria-label="Clear thread search"
              onClick={(event) => {
                event.currentTarget.parentElement?.querySelector("input")?.focus();
                search("");
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
        <Utility
          aria-label={"Switch company, " + company}
          tip={"Switch company · " + company}
          onClick={props.switchCompany}
        >
          <ListFilter size={16} />
        </Utility>
        <Utility aria-label="New thread" tip="New thread" onClick={() => open()}>
          <SquarePen size={16} />
        </Utility>
      </div>
      <div className="rc-scroll">
        <ul id="thread-results" aria-label="Threads">
          {matches.map(({ thread, preview }, i) => (
            <ThreadCard
              key={thread.id}
              thread={thread}
              preview={preview}
              company={company}
              chats={chats}
              highlighted={!!q && i === active}
              select={() => open(thread)}
            />
          ))}
        </ul>
        {!matches.length && (
          <p role="status" className="px-2 py-6 text-center text-xs text-muted-foreground">
            {q ? "No matching threads" : "No threads yet"}
          </p>
        )}
      </div>
      <footer data-slot="sidebar-footer">
        <Utility
          className="rc-back"
          onClick={props.back}
          tip={"Back to " + props.backLabel + " (Ctrl+J)"}
        >
          <ArrowLeft size={16} />
          <span className="truncate">Back to {props.backLabel.toLowerCase()}</span>
        </Utility>
        <Utility tip="Help & shortcuts" aria-label="Help & shortcuts" onClick={props.help}>
          <CircleHelp size={16} />
        </Utility>
        <Utility tip="Settings" aria-label="Settings" onClick={props.settings}>
          <Settings size={16} />
        </Utility>
      </footer>
      {!mobile && (
        <button
          className="rc-resize"
          aria-label="Resize sidebar"
          aria-description="Drag or use left and right arrows to resize. Double-click to reset."
          onPointerDown={(event) => {
            if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.clientX);
          }}
          onLostPointerCapture={() => saveWidth(width)}
          onDoubleClick={resetWidth}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Home") resetWidth();
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const current = event.currentTarget.parentElement?.offsetWidth ?? width;
            resize(current + (event.key === "ArrowRight" ? 16 : -16));
          }}
          onBlur={() => saveWidth(width)}
        />
      )}
    </aside>
  );
}
