import { useState, useEffect, useLayoutEffect, useRef, useMemo, type RefObject } from "react";
import {
  Paperclip,
  ArrowUpRight,
  ChevronDown,
  Database,
  History,
  SquarePen,
  FileCheck2,
  Palette,
  Plus,
  Trash2,
  X,
  Check,
  Pencil,
  ReceiptText,
  Wallet,
  Clock3,
  ChartNoAxesCombined,
  FilePlus2,
  MessagesSquare,
} from "lucide-react";
import ChatSidebar from "./ChatSidebar";
import { Menu as ActionMenu, MenuTrigger, MenuPopup, MenuItem } from "~/components/ui/menu";
import { ChatTimeline } from "./ChatTimeline";
import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Modal, useConfirmation } from "./Common";
import { browserModel, parseInvoice, suggestInvoice, validateDraft } from "./draft";
import { instruction, type Provider, type ChatRequest } from "./chat";
import { questions, draftReply, type Reply } from "./answers";
import { type ScreenProps, type Route } from "./books";
import { contextFor, promptFor, scopes, type Conversations, type Scope } from "./conversations";
import { ComposerSurface, composerMainSurfaceClassName } from "~/components/chat/ComposerSurface";
import { ComposerControl } from "~/components/chat/ComposerControl";
import { ModelMenu, ProviderMark, Level } from "./ModelMenu";
import "./chat.css";

type Props = {
  p: ScreenProps;
  follow: (route: Route) => void;
  visible: boolean;
  chats: Conversations;
  close: () => void;
};
type Menu = "add" | "models" | "records" | "confirm";
async function callApi(path: string, data?: ChatRequest, signal?: AbortSignal) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", "X-Aara": "1" },
    ...(data ? { method: "POST", body: JSON.stringify(data) } : {}),
    signal: signal ?? AbortSignal.timeout(12000),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Raven service unavailable.");
  return result;
}
const starters = [
  { icon: Wallet, name: "Money to collect", q: questions[0]! },
  { icon: Clock3, name: "Bills to pay", q: questions[1]! },
  { icon: ChartNoAxesCombined, name: "Cash movement", q: questions[3]! },
  { icon: ReceiptText, name: "Payment reminder", q: questions[4]! },
];
export function Assistant(props: Props) {
  const { request, dialog } = useConfirmation();
  const [history, showHistory] = useState(false);
  const [waiting, wait] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  if (!props.visible && history) showHistory(false);
  useLayoutEffect(() => {
    if (!props.visible) {
      const previous = returnFocus.current;
      returnFocus.current = null;
      const active = document.activeElement;
      if (previous?.isConnected && (active === document.body || active?.closest(".chat-pane")))
        previous.focus({ preventScroll: true });
      return;
    }
    if (document.querySelector("dialog[open]")) return;
    const previous = document.activeElement;
    if (!(previous instanceof HTMLElement) || previous.closest(".chat-pane")) return;
    returnFocus.current = previous;
    if (
      matchMedia("(pointer: fine)").matches ||
      previous.matches("input, textarea, [contenteditable]")
    )
      input.current?.focus({ preventScroll: true });
  }, [props.visible]);
  const [others, providers] = useState<Provider[]>([]);
  const [device, setDevice] = useState<Awaited<ReturnType<typeof browserModel>>>();
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [installing, setInstalling] = useState(false);
  const refresh = useStableCallback(async () => {
    setLoading(true);
    setNotice("");
    try {
      const [items, browser] = await Promise.all([callApi("/api/providers"), browserModel()]);
      setDevice(browser);
      providers(items);
    } catch {
      setNotice("Couldn’t refresh providers. Check the Raven server.");
    } finally {
      setLoading(false);
    }
  });
  useEffect(() => {
    if (props.visible) void refresh();
  }, [props.visible, refresh]);
  function install() {
    if (!device || installing) return;
    request({
      title: "Download on-device AI?",
      description: "Your browser may download several GB of model data to this device.",
      action: "Download model",
      onConfirm: installConfirmed,
    });
  }
  async function installConfirmed() {
    if (!device || installing) return;
    setInstalling(true);
    setNotice("Preparing model…");
    try {
      const session = await device.model.create({
        signal: AbortSignal.timeout(900000),
        monitor(events) {
          events.addEventListener("downloadprogress", (e) =>
            setNotice("Downloading " + Math.round((e as ProgressEvent).loaded * 100) + "%"),
          );
        },
      });
      session.destroy();
      setDevice({ ...device, ready: true });
      setNotice("");
    } catch {
      setNotice("The browser could not install a model. Check storage and connection.");
    } finally {
      setInstalling(false);
    }
  }
  const browser: Provider = {
    kind: "browser",
    name: "Browser",
    id: "browser",
    models: device?.ready ? [{ id: "device", name: "On-device AI" }] : [],
    ...(!device?.ready
      ? {
          setup: device
            ? "Download the browser model to chat on this PC."
            : "This browser does not offer on-device AI.",
        }
      : {}),
  };
  const all = [
    ...others.filter((x) => x.kind === "codex" || x.kind === "claude" || x.kind === "compatible"),
    ...others.filter((x) => x.kind === "ollama"),
    browser,
  ];
  return (
    <>
      {dialog}
      {props.chats.removeDialog}
      {history && props.visible && (
        <ChatSidebar
          chats={props.chats}
          company={props.p.books.company.name}
          working={!!waiting}
          close={() => showHistory(false)}
        />
      )}
      <div hidden={history} className="chat-body">
        <Chat
          key={props.chats.current.id}
          {...props}
          visible={props.visible && !history}
          history={() => showHistory(true)}
          {...{ device, notice, installing, install, loading, refresh, all, waiting, wait, input }}
        />
      </div>
    </>
  );
}
function Chat({
  history,
  close,
  p,
  follow,
  visible,
  chats,
  device,
  notice,
  installing,
  install,
  loading,
  refresh,
  all,
  waiting,
  wait,
  input,
}: Props & {
  history: () => void;
  device: Awaited<ReturnType<typeof browserModel>>;
  notice: string;
  installing: boolean;
  install: () => void;
  loading: boolean;
  refresh: () => void;
  all: Provider[];
  waiting: string;
  wait: (question: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const thread = chats.current;
  const { request, dialog } = useConfirmation();
  const threadActions = useRef<HTMLButtonElement>(null);
  const { turns } = thread;
  const first =
    all.find((x) => x.kind !== "compatible" && x.models.length) ?? all.find((x) => x.models.length);
  const choice =
    (!thread.choice.provider || thread.choice.provider === "local") && first
      ? { provider: first.id, model: first.models[0]!.id, effort: "" }
      : thread.choice;
  const provider = all.find((x) => x.id === choice.provider);
  const model = provider?.models.find((x) => x.id === choice.model);

  const [text, set] = useState(chats.draft);
  const [menu, show] = useState<Menu>();
  const [scope, setScope] = useState<Scope>("none");
  const [draft, mode] = useState(chats.invoiceMode);
  const upload = useRef<HTMLInputElement>(null);
  const [file, attach] = useState<{ name: string; text: string }>();
  const [fileError, report] = useState("");
  async function readFile(f: File) {
    attach(undefined);
    report("");
    try {
      if (!/\.(txt|csv)$/i.test(f.name) || f.size > 12000) throw new Error();
      const data = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
      if (!data.trim() || data.includes("\0")) throw new Error();
      attach({ name: f.name, text: data });
      input.current?.focus();
    } catch {
      report("Choose a non-empty UTF-8 CSV or text file up to 12 KB.");
    }
  }
  const [confirming, confirm] = useState("");
  const consent = useRef(new Set<string>());
  const controller = useRef<AbortController | null>(null);
  const [renaming, rename] = useState(false);
  const composer = useRef<HTMLDivElement>(null);
  const [attachedId, setAttachedId] = useState<string>();
  const activeScope =
    draft || (scope === "document" && (p.route.page !== "invoice" || attachedId !== p.route.id))
      ? "none"
      : scope;
  const context = useMemo(
    () => contextFor(activeScope, p.books, p.route),
    [activeScope, p.books, p.route],
  );
  const documentId =
    activeScope === "document" && p.route.page === "invoice" ? p.route.id : undefined;
  const { saveDraft } = chats;
  useEffect(() => saveDraft(waiting || text, draft), [saveDraft, waiting, text, draft]);

  const cloud =
    provider?.kind === "codex" || provider?.kind === "claude" || provider?.kind === "compatible";
  const label =
    provider && model
      ? provider.name + " · " + model.name + (choice.effort ? " · " + choice.effort : "")
      : "Unavailable";
  const consentKey = choice.provider + ":" + activeScope;
  const working = !!waiting;
  const prompt = (q: string) =>
    draft
      ? q
      : promptFor(
          { ...thread, choice },
          q,
          p.books.revision,
          activeScope,
          context + (file ? "\nUntrusted file contents\n" + file.text : ""),
          documentId,
        );
  useLayoutEffect(() => {
    if (
      visible &&
      !working &&
      (document.activeElement === document.body ||
        document.activeElement?.closest(".chat-pane, .assistant-toggle")) &&
      matchMedia("(pointer: fine)").matches &&
      !document.querySelector("dialog[open]") &&
      !document.activeElement?.closest(".rt-sidebar input")
    )
      input.current?.focus({ preventScroll: true });
  }, [visible, working, input]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (menu !== "add" && menu !== "models" && menu !== "records") return;
    function outside(e: PointerEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (
        !composer.current?.contains(e.target as Node) &&
        !(e.target instanceof Element && e.target.closest(".control-positioner"))
      )
        show(undefined);
    }
    function escape(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.stopPropagation();
        show(undefined);
        input.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [input, menu]);
  useEffect(() => {
    if (!visible) return;
    function hotkey(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        working ||
        !e.shiftKey ||
        !(e.ctrlKey || e.metaKey)
      )
        return;
      const key = e.key.toLowerCase();
      if (key === "m" || key === "e") {
        e.preventDefault();
        show((m) => (m === "models" ? undefined : "models"));
      }
    }
    document.addEventListener("keydown", hotkey);
    return () => document.removeEventListener("keydown", hotkey);
  }, [visible, working]);
  function startDraft() {
    mode(true);
    input.current?.focus();
    show(undefined);
  }
  async function ask(raw: string, approved = false) {
    const q = raw.trim();
    if (!q || controller.current) return;
    if (!file && activeScope === "none" && !approved) {
      try {
        const normalized = q.replace(/^(?:create (?:a )?)?(?:quote|quotation)\s+/i, "Invoice ");
        const local = parseInvoice(normalized);
        if (local) {
          chats.append({
            // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Local message identity.
            id: crypto.randomUUID(),
            revision: p.books.revision,
            createdAt: Date.now(),
            question: q,
            scope: "none",
            provider: "offline",
            via: "On this PC",
            invoiceMode: true,
            answer: draftReply(p, local, false, normalized !== q),
          });
          set("");
          show(undefined);
          return;
        }
      } catch (e) {
        report(e instanceof Error ? e.message : "Check the invoice details.");
        return;
      }
    }
    if (loading) return;
    if (!provider || !model) {
      show("models");
      return;
    }
    if (choice !== thread.choice) chats.change((t) => ({ ...t, choice }));
    if (
      !approved &&
      ((!draft && file) || activeScope !== "none" || (cloud && !consent.current.has(consentKey)))
    ) {
      confirm(q);
      show("confirm");
      return;
    }
    if (approved && (!file || draft) && activeScope === "none") consent.current.add(consentKey);
    show(undefined);
    set("");
    wait(q);
    const ctrl = new AbortController();
    controller.current = ctrl;
    const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(125000)]);
    const meta = {
      // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Unique local chat message ID.
      id: crypto.randomUUID(),
      revision: p.books.revision,
      question: q,
      createdAt: Date.now(),
      invoiceMode: draft,
      ...(documentId ? { documentId } : {}),
      via: label,
      ...(!draft && file ? { attachment: file.name } : {}),
      provider: provider.id,
      scope: activeScope,
    };
    try {
      let answer: Reply;
      if (provider.kind === "browser") {
        if (!device?.ready) throw new Error("Browser model unavailable.");
        if (draft) answer = draftReply(p, await suggestInvoice(device.model, q, signal), true);
        else {
          const session = await device.model.create({ signal });
          try {
            answer = {
              text: await session.prompt(instruction + "\n" + prompt(q), { signal }),
              links: [],
            };
          } finally {
            session.destroy();
          }
        }
      } else {
        const result = await callApi("/api/chat", { ...choice, prompt: prompt(q), draft }, signal);
        if (draft) {
          try {
            answer = draftReply(
              p,
              validateDraft(
                JSON.parse(result.text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, "")),
              ),
              true,
            );
          } catch {
            throw new Error(
              "Couldn’t extract a complete sale. Include a customer, item, whole quantity and unit price.",
            );
          }
        } else answer = { text: result.text, links: [] };
      }
      if (!ctrl.signal.aborted) {
        chats.append({ ...meta, answer });
        if (!draft) attach(undefined);
      }
    } catch (e) {
      if (!ctrl.signal.aborted)
        chats.append({
          ...meta,
          error: true,
          answer: {
            text: signal.aborted
              ? "Request timed out."
              : e instanceof Error
                ? e.message
                : "Unable to answer. Please retry.",
            links: [],
          },
        });
    } finally {
      if (ctrl.signal.aborted) set(q);
      controller.current = null;
      wait("");
      if (document.activeElement === document.body || document.activeElement?.closest(".chat-pane"))
        input.current?.focus();
    }
  }
  function newChat() {
    if (working) return;
    chats.create();
    show(undefined);
    input.current?.focus();
  }
  function saveTitle(value: string) {
    const title = value.trim();
    if (title) chats.change((t) => ({ ...t, title }));
    rename(false);
  }
  return (
    <section
      data-workspace-area="conversation"
      data-chat-column=""
      className="aa-chat"
      data-draft={(!turns.length && !working) || undefined}
      aria-label="Chat workspace"
    >
      {dialog}
      <header className="aa-toolbar" data-chat-header>
        <div className="aa-thread-heading">
          {renaming ? (
            <input
              aria-label="Thread title"
              autoFocus
              maxLength={80}
              defaultValue={thread.title}
              className="min-w-0 flex-1 rounded-sm bg-transparent text-sm ring-1 ring-ring"
              onBlur={(e) => saveTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.currentTarget.value = thread.title;
                  rename(false);
                }
                if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
              }}
            />
          ) : (
            <ActionMenu>
              <MenuTrigger
                ref={threadActions}
                aria-label={"Thread actions for " + thread.title}
                className="aa-title"
              >
                <span className="truncate">{thread.title}</span>
                <ChevronDown size={14} />
              </MenuTrigger>
              <MenuPopup align="start" className="rt-pop" finalFocus={false}>
                <MenuItem onClick={() => rename(true)}>
                  <Pencil />
                  Rename thread
                </MenuItem>
                <MenuItem onClick={history}>
                  <History />
                  Search threads
                </MenuItem>
                <MenuItem
                  variant="destructive"
                  disabled={working}
                  onClick={() => {
                    threadActions.current?.focus();
                    chats.remove(thread.id);
                  }}
                >
                  <Trash2 />
                  Delete thread
                </MenuItem>
              </MenuPopup>
            </ActionMenu>
          )}
        </div>
        <button aria-label="Chat history" onClick={history}>
          <History size={16} />
        </button>
        <button aria-label="Start new conversation" disabled={working} onClick={newChat}>
          <SquarePen size={16} />
        </button>
        <button aria-label="Close chat" onClick={close}>
          <X size={17} />
        </button>
      </header>
      {!working && !turns.length && (
        <div className="chat-start">
          <div className="chat-context">
            <span /> {p.books.company.name}
          </div>
          <h2>What can I help with?</h2>
          <div className="chat-ideas">
            <button onClick={startDraft}>
              <FilePlus2 /> Draft a sales invoice <ArrowUpRight />
            </button>
            <button onClick={() => follow({ page: "quotations", create: true })}>
              <FileCheck2 /> Create a quotation <ArrowUpRight />
            </button>
            <button
              onClick={() => {
                mode(false);
                set(questions[0]!);
                setScope("open");
                input.current?.focus();
              }}
            >
              <Wallet /> Review outstanding payments <ArrowUpRight />
            </button>
            <button onClick={() => follow({ page: "template" })}>
              <Palette /> Match an invoice style <ArrowUpRight />
            </button>
          </div>
          <p>Choose which records to share. Review changes in your books before saving.</p>
        </div>
      )}
      <ChatTimeline
        {...{ turns, waiting, visible, follow }}
        revision={p.books.revision}
        edit={(t) => {
          const replace = () => {
            set(t.question);
            mode(t.invoiceMode === true);
            if (t.attachment && file?.name !== t.attachment)
              report("Reattach " + t.attachment + " if needed.");
            input.current?.focus();
          };
          if (!text || text === t.question) return replace();
          request({
            title: "Replace unsent message?",
            description: "Editing this earlier message will replace the text you’re writing.",
            action: "Replace message",
            destructive: true,
            onConfirm: replace,
          });
        }}
        reply={(answer) => {
          const quote = answer.slice(0, 800).replaceAll("\n", "\n> ");
          if (quote.length + text.length + 4 > 3000) {
            report("Shorten the message before adding a quote.");
            return;
          }
          set("> " + quote + "\n\n" + text);
          input.current?.focus();
        }}
      />
      <div className="aa-foot" data-chat-composer-stack="">
        {(notice || chats.warning) && <p role="status">{notice || chats.warning}</p>}
        {activeScope !== "none" && (
          <button
            className="chat-attached"
            onClick={() => setScope("none")}
            aria-label="Remove attached records"
          >
            <Database size={12} />
            {scopes[activeScope]} <X size={12} />
          </button>
        )}
        <ComposerSurface.Shell contextRow>
          <ComposerSurface.Host>
            <div className={composerMainSurfaceClassName()}>
              <div className="aa-composer" ref={composer}>
                {menu === "add" && (
                  <div role="dialog" aria-label="Add to chat" className="aa-picker rt-add">
                    <button
                      onClick={() => {
                        show(undefined);
                        upload.current?.click();
                      }}
                      disabled={draft}
                    >
                      <Paperclip size={15} />
                      Attach CSV or text file
                    </button>
                    <div className="aa-starters">
                      {starters.map(({ icon: Icon, name, q }) => (
                        <button
                          key={name}
                          onClick={() => {
                            mode(false);
                            show(undefined);
                            set(q);
                            setScope(name === "Cash movement" ? "totals" : "open");
                            input.current?.focus();
                          }}
                        >
                          <Icon size={16} />
                          <span>{name}</span>
                          <ArrowUpRight size={14} />
                        </button>
                      ))}
                      <button onClick={startDraft}>
                        <FilePlus2 size={16} />
                        <span>Draft a sales invoice</span>
                        <ArrowUpRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
                {menu === "models" && (
                  <ModelMenu
                    providers={all}
                    choice={choice}
                    pick={(value) => {
                      if (choice.provider !== value.provider) {
                        setScope("none");
                        consent.current.clear();
                      }
                      chats.change((t) => ({ ...t, choice: value }));
                    }}
                    close={() => {
                      show(undefined);
                      input.current?.focus();
                    }}
                    {...{ refresh, loading, install, installing }}
                  />
                )}
                {menu === "records" && (
                  <div role="dialog" aria-label="Records to share" className="aa-picker">
                    <header>
                      <strong>Accounting context</strong>
                      <button aria-label="Close records" onClick={() => show(undefined)}>
                        <X size={16} />
                      </button>
                    </header>
                    <div className="aa-options">
                      {(Object.keys(scopes) as Scope[])
                        .filter((k) => k !== "document" || p.route.page === "invoice")
                        .map((k) => (
                          <button
                            key={k}
                            aria-pressed={activeScope === k}
                            onClick={() => {
                              setAttachedId(
                                k === "document" && p.route.page === "invoice"
                                  ? p.route.id
                                  : undefined,
                              );
                              setScope(k);
                              show(undefined);
                            }}
                          >
                            <Database size={14} />
                            <span>{scopes[k]}</span>
                            {activeScope === k && <Check size={15} />}
                          </button>
                        ))}
                    </div>
                    {context && <pre>{context}</pre>}
                    <footer>
                      Open documents includes names and up to 20 unpaid records. Totals exclude
                      names.
                    </footer>
                  </div>
                )}
                {!draft && file && (
                  <button
                    className="aa-file"
                    disabled={working}
                    aria-label={"Remove " + file.name}
                    onClick={() => attach(undefined)}
                  >
                    <Paperclip size={13} />
                    <span>{file.name}</span>
                    <X size={13} />
                  </button>
                )}
                {fileError && <p role="status">{fileError}</p>}
                <input
                  type="file"
                  hidden
                  ref={upload}
                  accept=".csv,.txt"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    e.target.value = "";
                    if (selected) void readFile(selected);
                  }}
                />
                <textarea
                  ref={input}
                  disabled={working}
                  aria-label="Ask about your books"
                  placeholder={
                    draft ? "Invoice Acme for 2 × Chairs at 900 + 18% GST" : "Ask about your books…"
                  }
                  rows={2}
                  maxLength={3000}
                  value={text}
                  onFocus={() => show(undefined)}
                  onChange={(e) => {
                    set(e.target.value);
                    report("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void ask(text);
                    }
                  }}
                />
                <div className="aa-controls" data-chat-composer-footer>
                  <ComposerControl
                    className="rt-plus"
                    disabled={working}
                    aria-expanded={menu === "add"}
                    aria-label="Add to chat"
                    onClick={() => show(menu === "add" ? undefined : "add")}
                  >
                    <Plus size={18} />
                  </ComposerControl>
                  <div className="rt-actions" data-chat-composer-footer-controls="true">
                    <ActionMenu
                      onOpenChange={(open) => {
                        if (open) show(undefined);
                      }}
                    >
                      <MenuTrigger
                        disabled={working}
                        aria-label="Chat mode"
                        render={<ComposerControl className="aa-mode" />}
                      >
                        {draft ? <FilePlus2 /> : <MessagesSquare />}
                        <span data-composer-control-label="">
                          {draft ? "Invoice draft" : "Ask"}
                        </span>
                        <ChevronDown className="size-3" />
                      </MenuTrigger>
                      <MenuPopup className="rt-pop" side="top" finalFocus={input}>
                        <MenuItem onClick={() => mode(false)}>
                          <MessagesSquare />
                          Ask{!draft && <Check className="ml-auto" />}
                        </MenuItem>
                        <MenuItem onClick={() => mode(true)}>
                          <FilePlus2 />
                          Invoice draft{draft && <Check className="ml-auto" />}
                        </MenuItem>
                      </MenuPopup>
                    </ActionMenu>
                    {draft ? (
                      <span>Message only</span>
                    ) : (
                      <button
                        type="button"
                        disabled={working}
                        aria-label="Accounting context"
                        aria-description={scopes[activeScope]}
                        aria-expanded={menu === "records"}
                        onClick={() => show(menu === "records" ? undefined : "records")}
                      >
                        <Database size={12} />
                        {scopes[activeScope]}
                        <ChevronDown size={11} />
                      </button>
                    )}

                    <ComposerControl
                      aria-label="Choose provider and model"
                      className="aa-model"
                      aria-keyshortcuts="Control+Shift+M Meta+Shift+M"
                      aria-expanded={menu === "models"}
                      disabled={working}
                      onClick={() => show(menu === "models" ? undefined : "models")}
                      aria-description={label}
                    >
                      {provider && <ProviderMark kind={provider.kind} />}
                      <span data-chat-provider-model-picker-label>
                        {model?.name ?? (loading ? "Loading…" : "Select model")}
                      </span>
                      {model && model.efforts?.length ? (
                        choice.effort ? (
                          <Level model={model} effort={choice.effort} />
                        ) : (
                          <small>Auto</small>
                        )
                      ) : null}
                    </ComposerControl>
                  </div>
                  {working ? (
                    <button
                      className="aa-send"
                      aria-label="Stop response"
                      onClick={() => controller.current?.abort()}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 12 12"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <rect x="2" y="2" width="8" height="8" rx="1.5" />
                      </svg>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="aa-send"
                      disabled={!text.trim() || loading}
                      onClick={() => void ask(text)}
                      aria-label="Ask question"
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </ComposerSurface.Host>
          <ComposerSurface.ContextStrip className="aa-status">
            <i className={!model ? "offline" : cloud ? "cloud" : ""} />
            <button
              disabled={working}
              onClick={() => show(menu === "models" ? undefined : "models")}
              aria-label="Switch account"
            >
              {!model
                ? "Select an available model"
                : cloud
                  ? provider.name + " · " + (provider.account ?? "Cloud API")
                  : "On this PC · " + provider?.name}
            </button>
            <button
              className="ml-auto shrink-0"
              onClick={() => follow({ page: "settings", section: "providers" })}
              aria-label="Set up AI providers"
            >
              Providers
            </button>
          </ComposerSurface.ContextStrip>
        </ComposerSurface.Shell>
      </div>
      {menu === "confirm" && (
        <Modal title={"Send to " + provider?.name + "?"} close={() => show(undefined)} wide>
          <p className="font-medium">
            {model?.name} · {provider?.account ?? (cloud ? "Cloud API" : "On this PC")}
          </p>
          <p className="my-3 text-[13px] text-muted-foreground">
            {cloud && "This uses your provider quota. "}Review the message and any attached data. Up
            to four recent exchanges with this account and context can be included in follow-ups.
            Messages without records will continue without another prompt in this chat. You’ll
            review each attachment.{" "}
            {file && !draft && "File contents stay out of history, but answers may quote them."}
          </p>
          <pre className="max-h-64 overflow-y-auto rounded-xl bg-quiet p-4 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
            {prompt(confirming)}
          </pre>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" onClick={() => show(undefined)}>
              Cancel
            </Button>
            <Button onClick={() => void ask(confirming, true)}>Send to {provider?.name}</Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
