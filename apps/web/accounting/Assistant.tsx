import { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  ArrowUp,
  Paperclip,
  ArrowUpRight,
  ChevronDown,
  Database,
  History,
  SquarePen,
  CircleStop,
  Sparkles,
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
  RotateCcw,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Copy, Modal } from "./Common";
import { browserModel, suggestInvoice, validateDraft } from "./draft";
import { instruction, type Provider, type ChatRequest } from "./chat";
import { questions, draftReply, type Reply } from "./answers";
import { type ScreenProps, type Route } from "./books";
import { contextFor, promptFor, scopes, type Conversations, type Scope } from "./conversations";
import { ModelMenu, ProviderMark } from "./ModelMenu";
import "./chat.css";

type Props = {
  p: ScreenProps;
  follow: (route: Route) => void;
  visible: boolean;
  chats: Conversations;
};
type Menu = "models" | "records" | "history" | "confirm";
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
  async function install() {
    if (
      !device ||
      installing ||
      !window.confirm("Your browser may download several GB for on-device AI. Continue?")
    )
      return;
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
    ...others.filter((x) => x.kind === "codex" || x.kind === "claude"),
    ...others.filter((x) => x.kind === "ollama"),
    browser,
  ];
  return (
    <Chat
      key={props.chats.current.id}
      {...props}
      {...{ device, notice, installing, install, loading, refresh, all }}
    />
  );
}
function Chat({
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
}: Props & {
  device: Awaited<ReturnType<typeof browserModel>>;
  notice: string;
  installing: boolean;
  install: () => void;
  loading: boolean;
  refresh: () => void;
  all: Provider[];
}) {
  const thread = chats.current;
  const { turns } = thread;
  const first = all.find((x) => x.models.length);
  const choice =
    (!thread.choice.provider || thread.choice.provider === "local") && first
      ? { provider: first.id, model: first.models[0]!.id, effort: "" }
      : thread.choice;
  const provider = all.find((x) => x.id === choice.provider);
  const model = provider?.models.find((x) => x.id === choice.model);
  const [text, set] = useState("");
  const [menu, show] = useState<Menu>();
  const [scope, setScope] = useState<Scope>("none");
  const [draft, mode] = useState(false);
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
  const [waiting, wait] = useState("");
  const [confirming, confirm] = useState("");
  const consent = useRef(new Set<string>());
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const activeScope =
    draft || (scope === "document" && p.route.page !== "invoice") ? "none" : scope;
  const context = contextFor(activeScope, p.books, p.route);

  const cloud = provider?.kind === "codex" || provider?.kind === "claude";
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
        );
  useLayoutEffect(() => {
    if ((visible || waiting || turns.length) && panel.current)
      panel.current.scrollTop = panel.current.scrollHeight;
  }, [visible, turns.length, waiting]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (menu !== "models" && menu !== "records") return;
    function outside(e: PointerEvent) {
      if (!composer.current?.contains(e.target as Node)) show(undefined);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        show(undefined);
        input.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [menu]);
  function startDraft() {
    mode(true);
    set("");
    input.current?.focus();
    show(undefined);
  }
  async function ask(raw: string, approved = false) {
    const q = raw.trim();
    if (!q || controller.current) return;
    if (!provider || !model) {
      show("models");
      return;
    }
    if (choice !== thread.choice) chats.change((t) => ({ ...t, choice }));
    if (
      !approved &&
      ((!draft && file) || (cloud && (activeScope !== "none" || !consent.current.has(consentKey))))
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
      input.current?.focus();
    }
  }
  function newChat() {
    if (working) return;
    chats.create();
    set("");
    mode(false);
    show(undefined);
    input.current?.focus();
  }
  return (
    <section className="aa-chat" aria-label="Chat workspace">
      <header className="aa-toolbar">
        <button className="aa-title" onClick={() => show("history")} disabled={working}>
          <MessagesSquare size={15} />
          <span>{thread.title}</span>
          <ChevronDown size={14} />
        </button>
        <button aria-label="Chat history" disabled={working} onClick={() => show("history")}>
          <History size={16} />
        </button>
        <button aria-label="Start new conversation" disabled={working} onClick={newChat}>
          <SquarePen size={16} />
        </button>
      </header>
      <div className="aa-scroll" ref={panel} aria-live="polite">
        {!turns.length && !working ? (
          <div className="aa-intro">
            <p>{p.books.company.name}</p>
            <h2>What would you like to work on?</h2>
            <div className="aa-starters">
              {starters.map(({ icon: Icon, name, q }) => (
                <button
                  key={name}
                  onClick={() => {
                    mode(false);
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
        ) : (
          <div className="aa-log">
            {turns.map((t) => (
              <article key={t.id}>
                <p className="aa-question">
                  {t.attachment && (
                    <small>
                      <Paperclip size={12} />
                      {t.attachment}
                    </small>
                  )}
                  {t.question}
                </p>
                <div className="aa-via">
                  <Sparkles size={13} />
                  {t.via}
                </div>
                <p className={t.error ? "text-destructive" : ""}>{t.answer.text}</p>
                {t.revision !== p.books.revision ? (
                  <small>Books changed since this answer.</small>
                ) : (
                  <>
                    {t.answer.reminder && <div className="aa-message">{t.answer.reminder}</div>}
                    {t.answer.links.map((l) => (
                      <button
                        className="aa-action"
                        key={JSON.stringify(l.route)}
                        onClick={() => follow(l.route)}
                      >
                        <span>{l.label}</span>
                        <ArrowUpRight size={14} />
                      </button>
                    ))}
                  </>
                )}
                <div className="aa-response-tools">
                  {!t.error && <Copy value={t.answer.reminder ?? t.answer.text} />}
                  <button
                    disabled={working}
                    onClick={() => {
                      set(t.question);
                      input.current?.focus();
                    }}
                  >
                    <RotateCcw size={12} /> {t.error ? "Retry" : "Ask again"}
                  </button>
                </div>
              </article>
            ))}
            {working && (
              <article>
                <p className="aa-question">{waiting}</p>
                <div className="aa-via">
                  <Sparkles className="animate-pulse" size={14} />
                  {label} · Thinking…
                </div>
              </article>
            )}
          </div>
        )}
      </div>
      <div className="aa-foot">
        {(notice || chats.warning) && <p role="status">{notice || chats.warning}</p>}
        <div className="aa-composer" ref={composer}>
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
                show(undefined);
                input.current?.focus();
              }}
              close={() => show(undefined)}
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
                Open documents includes names and up to 20 unpaid records. Totals exclude names.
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
          {!draft && fileError && <p role="status">{fileError}</p>}
          <div className="aa-context">
            {!draft && (
              <>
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
                <button
                  aria-label="Attach CSV or text file"
                  disabled={working}
                  onClick={() => upload.current?.click()}
                >
                  <Paperclip size={14} />
                </button>
              </>
            )}
            <label className="aa-mode">
              {draft ? <FilePlus2 size={13} /> : <MessagesSquare size={13} />}
              <select
                aria-label="Chat mode"
                disabled={working}
                value={draft ? "draft" : "ask"}
                onChange={(e) => {
                  mode(e.target.value === "draft");
                  show(undefined);
                  input.current?.focus();
                }}
              >
                <option value="ask">Ask</option>
                <option value="draft">Invoice draft</option>
              </select>
              <ChevronDown size={11} />
            </label>
            {draft ? (
              <span>Message only</span>
            ) : (
              <button
                type="button"
                disabled={working}
                aria-label="Accounting context"
                onClick={() => show(menu === "records" ? undefined : "records")}
              >
                <Database size={12} />
                {scopes[activeScope]}
                <ChevronDown size={11} />
              </button>
            )}
          </div>
          <textarea
            ref={input}
            disabled={working}
            aria-label="Ask about your books"
            placeholder={draft ? "Describe a sale…" : "Ask about your books…"}
            rows={2}
            maxLength={3000}
            value={text}
            onFocus={() => show(undefined)}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask(text);
              }
            }}
          />
          <div className="aa-controls">
            <button
              aria-label="Choose provider and model"
              className="aa-model"
              aria-expanded={menu === "models"}
              disabled={working}
              onClick={() => show(menu === "models" ? undefined : "models")}
              aria-description={label}
            >
              {provider && <ProviderMark kind={provider.kind} />}
              <span>{model?.name ?? (loading ? "Loading…" : "Select model")}</span>
              <ChevronDown size={13} />
            </button>
            {!!model?.efforts?.length && (
              <label className="aa-effort">
                <select
                  aria-label="Reasoning effort"
                  disabled={working}
                  value={choice.effort}
                  onChange={(e) => {
                    const effort = e.target.value;
                    chats.change((t) => ({ ...t, choice: { ...choice, effort } }));
                  }}
                >
                  <option value="">Auto</option>
                  {model.efforts.map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
                <ChevronDown size={12} />
              </label>
            )}
            {working ? (
              <button
                className="aa-send"
                aria-label="Stop response"
                onClick={() => controller.current?.abort()}
              >
                <CircleStop size={18} />
              </button>
            ) : (
              <button
                type="button"
                className="aa-send"
                disabled={!text.trim() || loading}
                onClick={() => void ask(text)}
                aria-label="Ask question"
              >
                <ArrowUp size={18} />
              </button>
            )}
          </div>
        </div>
        <div className="aa-status">
          <i className={cloud ? "cloud" : ""} />
          {!model
            ? "Select an available model"
            : cloud
              ? provider.name + " · " + (provider.account ?? "Cloud API")
              : "On this PC · " + provider?.name}
        </div>
      </div>
      {menu === "history" && (
        <Modal title="Chat history" close={() => show(undefined)}>
          <p className="mb-4 text-xs text-muted-foreground">
            Saved in this browser for {p.books.company.name}.
          </p>
          <div className="aa-threads">
            {chats.threads.map((t) => (
              <div key={t.id}>
                <button
                  aria-pressed={t.id === thread.id}
                  onClick={() => {
                    chats.select(t.id);
                    show(undefined);
                  }}
                >
                  <MessagesSquare size={15} />
                  <span>{t.title}</span>
                </button>
                <button
                  aria-label={"Rename " + t.title}
                  onClick={() => {
                    const title = window.prompt("Name this conversation", t.title)?.trim();
                    if (title) chats.change((x) => ({ ...x, title: title.slice(0, 80) }), t.id);
                  }}
                >
                  <Pencil size={14} />
                </button>
                <button aria-label={"Delete " + t.title} onClick={() => chats.remove(t.id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <Button className="mt-5" onClick={newChat}>
            <SquarePen />
            New chat
          </Button>
        </Modal>
      )}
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
