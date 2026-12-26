import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeftRight,
  ChevronRight,
  CircleHelp,
  FileText,
  Folder,
  LayoutGrid,
  Menu,
  MessageCircle,
  PanelLeft,
  Plus,
  Search,
  SquarePen,
  X,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useResizableWidth } from "~/hooks/useResizableWidth";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/cn";
import {
  overview,
  resolveTopic,
  snapshot,
  topicView,
  type Entry,
  type Month,
  type Page,
  type View,
} from "@t3tools/client-runtime/accounting-demo";
import { brand, company, Dialog, IconButton, Mark } from "./Common";
import { Conversation, initialThreads, type Thread, type Turn } from "./Conversation";
import { Find, RecordDetails } from "./RecordDialogs";
import { ReminderEditor } from "./ReminderEditor";
import { fileKey, Workspace } from "./Workspace";
import "./theme.css";

const pages = {
  Overview: LayoutGrid,
  Transactions: ArrowLeftRight,
  Invoices: FileText,
  Files: Folder,
};
const pane = "min-w-0 rounded-[18px] border border-[#e2e3eb] bg-white shadow-[0_1px_3px_#23234408]";
const navRow =
  "flex h-9.5 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] font-medium text-[#53596c] hover:bg-[#eaeaf2] aria-current:bg-[#e8e6ff] aria-current:text-[#5543dc]";
type Modal = "find" | "help" | "company" | Entry;

function App() {
  const wide = useMediaQuery({ min: 1110 });
  const narrow = useMediaQuery({ max: 880 });
  const [hidden, setHidden] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [focus, setFocus] = useState(false);
  const [tab, setTab] = useState<"chat" | "books">("books");
  const [month, changeMonth] = useState<Month>("December");
  const [view, setView] = useState<View>(overview);
  const [threads, setThreads] = useState<Thread[]>(initialThreads);
  const [active, setActive] = useState(1);
  const [context, setContext] = useState<Entry>();
  const [modal, setModal] = useState<Modal>();
  const [files, setFiles] = useState<File[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [drag, setDrag] = useState(false);
  const thread = threads.find((t) => t.id === active)!;
  const books = snapshot(month);
  const sidebar = wide && !hidden && !focus;
  const large = useMediaQuery({ min: 1280 });
  const defaultWidth = useMediaQuery({ min: 1450 }) ? 425 : large ? 380 : wide ? 340 : 335;
  const chat = useResizableWidth({
    storageKey: "accounting:chat-width",
    defaultWidth,
    minWidth: 310,
    maxWidth: 560,
    edge: "right",
  });
  const showChat = narrow ? tab === "chat" : !focus;
  const showBooks = !narrow || tab === "books";
  function open(view: View, targetMonth = month) {
    setView(view);
    changeMonth(targetMonth);
    setTab("books");
    setDrawer(false);
  }
  function talk() {
    setFocus(false);
    setDrawer(false);
    setTab("chat");
  }
  function ask(question: string, period: Month, entry?: Entry) {
    const topic = resolveTopic(question, entry);
    if (!entry && topic !== "compare") {
      if (/november/i.test(question)) period = "November";
      if (/december/i.test(question)) period = "December";
    }
    const turn: Turn = {
      id: (thread.turns.at(-1)?.id ?? 0) + 1,
      topic,
      question,
      month: period,
      ...(entry ? { entry } : {}),
    };
    const title = thread.turns.length ? thread.title : question;
    setThreads([
      { ...thread, title, turns: [...thread.turns, turn] },
      ...threads.filter((t) => t.id !== active),
    ]);
    const destination = topicView(topic, entry);
    if (destination) open(destination, period);
    setContext(undefined);
    setModal(undefined);
    talk();
  }
  function switchThread(t: Thread) {
    setActive(t.id);
    const last = t.turns.at(-1);
    if (last) open(topicView(last.topic, last.entry) ?? overview, last.month);
    setContext(undefined);
    talk();
  }
  function createThread() {
    if (!thread.turns.length) {
      talk();
      return;
    }
    const existing = threads.find((t) => !t.turns.length);
    const next = existing ?? { id: threads.length + 1, title: "New chat", turns: [] };
    if (!existing) setThreads([next, ...threads]);
    switchThread(next);
  }
  function add(selected: FileList) {
    const indexed = new Map(
      [...files, ...Array.from(selected)].map((file) => [fileKey(file), file]),
    );
    setFiles([...indexed.values()]);
    open({ page: "Files", filter: "All" });
  }
  const close = () => setModal(undefined);
  const shortcut = useStableCallback((e: KeyboardEvent) => {
    if (e.key === "Escape" && !modal) {
      setDrawer(false);
      setFocus(false);
    }
    if (modal || !(e.metaKey || e.ctrlKey)) return;
    if (e.key.toLowerCase() === "k") {
      e.preventDefault();
      setDrawer(false);
      setModal("find");
    }
    if (e.key.toLowerCase() === "b" && wide) {
      e.preventDefault();
      setHidden(!hidden);
    }
  });
  useEffect(() => {
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [shortcut]);

  const navigation = (
    <div className="flex h-full flex-col gap-1 px-3 pb-4">
      <button
        className={cn(
          navRow,
          "mb-1 border border-input bg-white text-foreground shadow-xs/5 hover:bg-white/65",
        )}
        onClick={createThread}
      >
        <Plus size={17} />
        New chat
      </button>
      <button
        className={navRow}
        onClick={() => {
          setDrawer(false);
          setModal("find");
        }}
      >
        <Search size={16} />
        Search
        <span className="ml-auto rounded-md border border-[#dddfe8] px-1.5 text-[10px] text-muted-foreground">
          Ctrl K
        </span>
      </button>
      <div className="mt-4 mb-1 px-3 text-[11px] font-semibold tracking-[.025em] text-[#878b9d]">
        Workspace
      </div>
      {(Object.keys(pages) as Page[]).map((page) => {
        const Icon = pages[page];
        return (
          <button
            className={navRow}
            key={page}
            aria-current={view.page === page ? "page" : undefined}
            onClick={() => open({ page, filter: "All" })}
          >
            <Icon size={17} />
            {page}
            {page === "Invoices" && (
              <span
                aria-label={books.due.length + " past due"}
                className="ml-auto rounded-md bg-[#ffe8d8] px-1.5 py-0.5 text-[11px] font-semibold text-[#a45625]"
              >
                {books.due.length}
              </span>
            )}
            {page === "Files" && !!files.length && (
              <span className="ml-auto text-xs">{files.length}</span>
            )}
          </button>
        );
      })}
      <div className="mt-5 mb-1 px-3 text-[11px] font-semibold tracking-[.025em] text-[#878b9d]">
        Recent chats
      </div>
      <div className="min-h-10 flex-1 space-y-0.5 overflow-y-auto">
        {threads.map((t) => (
          <button
            key={t.id}
            className={cn(
              navRow,
              "font-normal",
              t.id === active && "bg-[#e8e9f0] font-medium text-foreground",
            )}
            onClick={() => switchThread(t)}
          >
            <MessageCircle className="text-muted-foreground" size={15} />
            <span dir="auto" className="truncate">
              {t.title}
            </span>
          </button>
        ))}
      </div>
      <button
        className={navRow}
        onClick={() => {
          setModal("help");
          setDrawer(false);
        }}
      >
        <CircleHelp size={16} />
        Help & shortcuts
      </button>
      <button
        className="mt-2 flex items-center gap-2.5 border-t border-[#dedfe8] px-2 pt-4 text-left"
        aria-description="About this sample workspace"
        onClick={() => {
          setDrawer(false);
          setModal("company");
        }}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ddd9ff] text-[12px] font-semibold text-[#4d3acb]">
          AM
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">Alex Morgan</span>
          <small className="text-muted-foreground">Owner</small>
        </span>
        <ChevronRight size={14} className="text-muted-foreground" />
      </button>
    </div>
  );

  return (
    <div
      className="fixed inset-0 flex flex-col bg-[#f4f5f9]"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length) add(e.dataTransfer.files);
      }}
    >
      <header className="flex h-[60px] shrink-0 items-center gap-2 pr-3">
        <div
          className={cn(
            "flex shrink-0 items-center gap-2 pl-3",
            sidebar ? "w-[208px] justify-between pr-3 pl-5 2xl:w-[224px]" : "",
          )}
        >
          <button
            onClick={() => {
              setFocus(false);
              open(overview);
            }}
            className="flex items-center gap-1.5 text-[23px] font-bold tracking-[-.055em]"
          >
            <Mark />
            {brand}
          </button>
          {(!focus || narrow) && (
            <IconButton
              label="Toggle navigation"
              icon={wide ? PanelLeft : Menu}
              onClick={() => (wide ? setHidden(!hidden) : setDrawer(!drawer))}
            />
          )}
        </div>
        {!narrow && (
          <>
            <button
              className="flex shrink-0 items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] font-medium hover:bg-[#e7e9f0]"
              onClick={() => setModal("company")}
            >
              <span className="grid size-[22px] place-items-center rounded-[7px] bg-[#262835] text-[12px] text-white">
                ✳
              </span>
              {company}
            </button>
            <ChevronRight size={14} className="text-[#a1a5b3]" />
            <span className="truncate pl-1 text-[13px] font-medium text-muted-foreground">
              {thread.title}
            </span>
            <IconButton icon={SquarePen} label="Start new chat" onClick={createThread} />
          </>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {narrow ? (
            <>
              <button
                onClick={() => setModal("company")}
                className="text-[11px] font-medium text-muted-foreground"
              >
                Demo
              </button>
              <div className="flex rounded-xl bg-[#e8e9f1] p-1">
                {(["chat", "books"] as const).map((t) => (
                  <button
                    key={t}
                    aria-pressed={tab === t}
                    onClick={() => setTab(t)}
                    className="rounded-[9px] px-3 py-1.5 text-xs font-medium aria-pressed:bg-white aria-pressed:shadow-sm"
                  >
                    {t === "chat" ? "Chat" : "Books"}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <button
                className="flex items-center gap-1.5 rounded-lg p-2 text-xs font-medium text-muted-foreground hover:bg-[#eaeaf2]"
                onClick={() => setModal("company")}
              >
                <span className="size-1.5 rounded-full bg-[#8373ef]" />
                Sample data
              </button>
              <IconButton
                label={focus ? "Show chat" : "Expand books"}
                icon={focus ? Minimize2 : Maximize2}
                onClick={() => setFocus(!focus)}
              />
            </>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        {sidebar && (
          <aside aria-label="Sidebar" className="w-[208px] shrink-0 overflow-y-auto 2xl:w-[224px]">
            {navigation}
          </aside>
        )}
        {drawer && !wide && (
          <div className="fixed inset-0 z-30 flex bg-[#1b183d44]" onClick={() => setDrawer(false)}>
            <aside
              className="flex w-[242px] flex-col overflow-y-auto bg-quiet shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-4 text-xl font-bold">
                {brand}
                <IconButton label="Close navigation" icon={X} onClick={() => setDrawer(false)} />
              </div>
              <div className="flex-1">{navigation}</div>
            </aside>
          </div>
        )}
        <main className={cn("flex min-w-0 flex-1 gap-2.5 pr-2.5 pb-2.5", !sidebar && "pl-2.5")}>
          <section
            className={cn(
              pane,
              "relative",
              !showChat && "hidden",
              narrow ? "flex-1" : "w-(--resizable-width) max-w-[42%] shrink-0",
            )}
            aria-label="Chat"
            style={{ "--resizable-width": chat.width + "px" } as React.CSSProperties}
          >
            <Conversation
              key={thread.id}
              month={month}
              thread={thread}
              context={context}
              clearContext={() => setContext(undefined)}
              add={add}
              ask={ask}
              inspect={setModal}
              open={open}
            />
            {!narrow && (
              <button
                aria-description="Drag to resize chat or double-click to reset"
                aria-label="Resize chat"
                className="absolute inset-y-4 -right-3 w-3 cursor-col-resize touch-none rounded-lg hover:bg-primary/10"
                {...chat.handlers}
                onDoubleClick={() => chat.setWidth(defaultWidth)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                    e.preventDefault();
                    chat.setWidth(chat.width + (e.key === "ArrowLeft" ? -15 : 15));
                  }
                }}
              />
            )}
          </section>
          <section className={cn(pane, "flex-1", !showBooks && "hidden")} aria-label="Books">
            {view.reminderId ? (
              <ReminderEditor
                books={books}
                selected={view.reminderId}
                drafts={drafts}
                edit={(id, value) => setDrafts({ ...drafts, [id]: value })}
                show={open}
              />
            ) : (
              <Workspace
                key={[view.page, month, view.day, view.filter].join("-")}
                books={books}
                view={view}
                show={open}
                setMonth={(value) => open({ page: view.page, filter: view.filter }, value)}
                inspect={setModal}
                files={files}
                add={add}
                remove={(file) => setFiles(files.filter((f) => f !== file))}
              />
            )}
          </section>
        </main>
      </div>
      {drag && (
        <div
          className="absolute inset-3 z-40 grid place-items-center rounded-2xl border-2 border-dashed border-primary bg-white/95 text-lg font-medium text-primary"
          onDragLeave={() => setDrag(false)}
        >
          Drop files to preview
        </div>
      )}
      {modal === "find" && <Find books={books} close={close} inspect={setModal} />}
      {modal === "help" && (
        <Dialog title="Getting around" close={close}>
          <div className="space-y-3 text-sm leading-6">
            <p>
              Open a day on the chart to see its payments. Select a transaction, then choose{" "}
              <b>Ask {brand}</b> to bring it into chat.
            </p>
            <p>
              Try “Who still owes me money?” or “Compare months”. Demo answers use sample records
              and preset topics.
            </p>
            <p>
              Drop a file anywhere to preview it in Files. You can also use the paperclip in chat.
            </p>
            <p>
              <b>Ctrl K</b> opens search. <b>Enter</b> sends a question and <b>Shift Enter</b>{" "}
              starts a new line.
            </p>
          </div>
        </Dialog>
      )}
      {modal === "company" && (
        <Dialog title={company} close={close}>
          <div className="space-y-3 leading-6">
            <p>
              You’re exploring a sample company as Alex Morgan, the owner. The books contain
              fictional records for November and December 2026, in Indian rupees.
            </p>
            <p>
              Chat uses built-in examples. No bank, AI service or email account is connected. Files
              and chat edits clear on refresh.
            </p>
          </div>
        </Dialog>
      )}
      {modal && typeof modal === "object" && (
        <RecordDetails
          row={modal}
          close={close}
          context={() => {
            setContext(modal);
            close();
            talk();
          }}
          draft={() => ask("Draft a payment reminder", modal.month, modal)}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
