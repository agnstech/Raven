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
  ScrollText,
  Wallet,
  Clock3,
  ChartNoAxesCombined,
  FilePlus2,
  ShieldCheck,
  ArrowUp,
  Square,
} from "lucide-react";
import ChatSidebar from "./ChatSidebar";
import { Menu as ActionMenu, MenuTrigger, MenuPopup, MenuItem } from "~/components/ui/menu";
import { ChatTimeline } from "./ChatTimeline";
import { Button } from "~/components/ui/button";
import { modelsForChat, resolveModel, useAiProviders } from "./aiPreferences";
import { Modal, useConfirmation } from "./Common";
import { suggestInvoice, validateDraft } from "./draft";
import {
  canApply,
  invoiceIntent,
  lineRequest,
  localAnswer,
  localDocumentAction,
  mayRun,
  newDraft,
  paymentCommand,
  permissions,
  savedAction,
  type ChatAction,
  type Permission,
} from "./chatActions";
import { ChatSources } from "./ChatSources";
import { expenseExample, expenseReply, isExpenseCommand } from "./expenseDraft";
import { isPaymentCommand, paymentReply, reviewPayment } from "./paymentDraft";
import { prepareExpense } from "./voucherDraftStore";
import type { Selection, ChatRequest } from "./chat";
import { ravenInstruction } from "./ravenGuide";
import { ChatGuide } from "./GuideDialog";
import { questions, draftReply, type Reply } from "./answers";
import { today, type ScreenProps, type Route } from "./books";
import {
  contextFor,
  promptFor,
  scopes,
  useConversations,
  type Conversations,
  type Scope,
} from "./conversations";
import { ComposerSurface, composerMainSurfaceClassName } from "~/components/chat/ComposerSurface";
import { ComposerControl } from "~/components/chat/ComposerControl";
import { ModelMenu, ProviderMark } from "./ModelMenu";
import { PickContext, PickPreview, type PagePick } from "./PickContext";
import "./chat.css";

type Props = {
  p: ScreenProps;
  follow: (route: Route) => void;
  visible: boolean;
  onPickingChange?: (picking: boolean) => void;
  chats: Conversations;
  close: () => void;
};
type Menu =
  | "add"
  | "models"
  | "records"
  | { question: string; destination: string; preview: string };
async function sendChat(data: ChatRequest, signal: AbortSignal) {
  const res = await fetch("/api/chat", {
    headers: { "Content-Type": "application/json", "X-Aara": "1" },
    method: "POST",
    body: JSON.stringify(data),
    redirect: "error",
    signal,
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
export function Assistant(inputProps: Omit<Props, "chats">) {
  const props = { ...inputProps, chats: useConversations(inputProps.p.books.company.id) };
  const catalog = useAiProviders(props.visible);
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
  return (
    <>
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
          key={JSON.stringify([props.p.books.company.id, props.chats.current.id])}
          {...props}
          visible={props.visible && !history}
          history={() => showHistory(true)}
          {...{ catalog, waiting, wait, input }}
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
  onPickingChange,
  chats,
  catalog,
  waiting,
  wait,
  input,
}: Props & {
  history: () => void;
  catalog: ReturnType<typeof useAiProviders>;
  waiting: string;
  wait: (question: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const thread = chats.current;
  const { request, dialog } = useConfirmation();
  const threadActions = useRef<HTMLButtonElement>(null);
  const { turns } = thread;
  const { device, loading, failed, providers, prefs, warning } = catalog;
  const { visible: all, choice: defaultChoice } = modelsForChat(providers, prefs);
  const [temporary, override] = useState<Selection>();
  const saved =
    turns.length && thread.choice.provider && thread.choice.provider !== "local"
      ? thread.choice
      : defaultChoice;
  const { provider, model, choice } = resolveModel(all, temporary ?? saved);
  const notice = warning || (failed ? "Couldn’t refresh providers. Retry in AI settings." : "");
  const [text, set] = useState(chats.draft);
  const expense = isExpenseCommand(text);
  const payment = isPaymentCommand(paymentCommand(text));
  const localEntry = expense || payment;
  const entryName = expense
    ? "Expense"
    : /^\/receipt/i.test(paymentCommand(text))
      ? "Receipt"
      : "Payment";
  const exampleNumber =
    p.books.company.prefix + (entryName === "Receipt" ? "-00001" : "-PUR-00001");
  const composerWarning = chats.warning || (localEntry ? "" : notice);
  const [menu, show] = useState<Menu>();
  const [scope, setScope] = useState<Scope>("none");
  const [permission, setPermission] = useState<Permission>("supervised");
  const [pending, setPending] = useState<{ action: ChatAction; question: string }>();
  const [chooser, chooseSource] = useState(false);
  const saving = useRef(false);
  const [savingLocal, setSavingLocal] = useState(false);
  const permissionLabel = permissions.find((option) => option.id === permission)!.label;
  const upload = useRef<HTMLInputElement>(null);
  const [file, attach] = useState<{ name: string; text: string }>();
  const [pick, setPick] = useState<PagePick & { revision: number }>();
  const outdated = pick && pick.revision !== p.books.revision;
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
  const confirming = typeof menu === "object" ? menu : undefined;
  const consent = useRef(new Set<string>());
  const controller = useRef<AbortController | null>(null);
  const [renaming, rename] = useState(false);
  const composer = useRef<HTMLDivElement>(null);
  const [attachedId, setAttachedId] = useState<string>();
  const activeScope =
    scope === "document" && (p.route.page !== "invoice" || attachedId !== p.route.id)
      ? "none"
      : scope;
  const draft = !pick && !file && activeScope === "none" && invoiceIntent(text);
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
      ? [provider.name, provider.account, model.name, choice.effort].filter(Boolean).join(" · ")
      : "Unavailable";
  const consentKey = JSON.stringify([
    choice.provider,
    provider?.account,
    choice.model,
    activeScope,
    draft,
  ]);
  const working = !!waiting || savingLocal;
  const attachment = !draft && !!(file || pick);
  const prompt = (q: string) =>
    draft
      ? q
      : promptFor(
          { ...thread, choice },
          q,
          p.books.revision,
          activeScope,
          context +
            (pick
              ? "\nUntrusted page selection\n" +
                JSON.stringify({ label: pick.label, text: pick.text })
              : "") +
            (file ? "\nUntrusted file contents\n" + file.text : ""),
          documentId,
        );
  const reviewChanged =
    !!confirming &&
    (outdated ||
      confirming.destination !== consentKey ||
      !model ||
      confirming.preview !== prompt(confirming.question));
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
    if (!visible || localEntry) return;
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
  }, [visible, working, localEntry]);
  function startDraft() {
    setScope("none");
    setPick(undefined);
    report("");
    if (!invoiceIntent(text)) set("Invoice " + text);
    input.current?.focus();
    show(undefined);
  }
  function startExpense() {
    show(undefined);

    setScope("none");
    report("");
    if (!expense) set("/expense " + text);
    input.current?.focus();
  }
  function startPayment(receipt: boolean) {
    show(undefined);

    setScope("none");
    report("");
    set((receipt ? "/receipt " : "/payment ") + text.replace(/^\s*\/(receipt|payment)\s*/i, ""));
    input.current?.focus();
  }
  function review(route: Route) {
    if (
      (route.page === "invoice" && !p.books.invoices.some((row) => row.id === route.id)) ||
      (route.page === "quotations" &&
        route.id &&
        !p.books.quotations.some((row) => row.id === route.id)) ||
      (route.page === "orders" && route.id && !p.books.orders.some((row) => row.id === route.id))
    ) {
      report("This document is no longer available. Check the register and ask again.");
      return;
    }
    if (route.page === "invoice" && route.payment) {
      if (p.busy) {
        report("Finish saving before reviewing this payment.");
        return;
      }
      try {
        const invoice = reviewPayment(p.books, route.id, route.payment, today());
        p.pay(invoice, route.payment);
      } catch (error) {
        report(error instanceof Error ? error.message : "Prepare this payment again.");
      }
      return;
    }
    if (route.page === "vouchers" && route.expense) {
      if (p.busy) {
        report("Finish saving before opening this expense.");
        return;
      }
      const result = prepareExpense(p.books.company.id, route.expense);
      if (result === "invalid") {
        report("This expense suggestion is incomplete. Prepare it again in Chat.");
        return;
      }
      if (result === "unfinished") {
        request({
          title: "You have an unfinished voucher",
          description:
            "Your existing voucher is unchanged. Finish or discard it in Vouchers before reviewing this suggestion.",
          action: "Open unfinished voucher",
          onConfirm: () => {
            follow({ page: "vouchers", create: true });
            if (matchMedia("(max-width: 1020px)").matches) close();
          },
        });
        return;
      }
    }
    if (route.page === "vouchers" && matchMedia("(max-width: 1020px)").matches) close();
    // Reopening the same suggestion still needs to open the editor after a discard.
    follow(route.page === "vouchers" && route.expense ? { ...route } : route);
  }
  function appendLocal(question: string, answer: Reply, revision = p.books.revision) {
    chats.append({
      // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Local chat message identity.
      id: crypto.randomUUID(),
      revision,
      createdAt: Date.now(),
      question,
      scope: "none",
      provider: "offline",
      via: "On this PC",
      answer,
    });
    set("");
    report("");
    show(undefined);
  }
  async function applyAction(action: ChatAction, question: string) {
    if (saving.current) return;
    if (p.member || p.busy || !canApply(action, p.books, today())) {
      setPending(undefined);
      report("Books changed or another save is in progress. Check the request and try again.");
      return;
    }
    saving.current = true;
    setSavingLocal(true);
    setPending(undefined);
    show(undefined);
    try {
      const next = await p.save(action.command);
      appendLocal(question, savedAction(action, next), next.revision);
    } catch (error) {
      report(
        error instanceof Error
          ? error.message
          : "Could not confirm the change. Check the register before retrying.",
      );
    } finally {
      saving.current = false;
      setSavingLocal(false);
    }
  }
  async function ask(raw: string, approved = false) {
    const q = raw.trim();
    if (outdated || working || pending || saving.current || p.member) return;
    if (!q || controller.current || (approved && (!confirming || reviewChanged))) return;
    const localExpense = isExpenseCommand(q);
    const paymentText = paymentCommand(q);
    const localPayment = isPaymentCommand(paymentText);
    const day = today();
    if (!approved) {
      try {
        const document = localDocumentAction(q, p.books, day);
        const parsed = !localExpense && !localPayment && !document ? lineRequest(q) : undefined;
        if (
          (localExpense || localPayment || document || parsed) &&
          (pick || file || activeScope !== "none")
        ) {
          report("Remove attachments and shared records to prepare this entry on this PC.");
          return;
        }
        if (document && "reply" in document) return appendLocal(q, document.reply);
        const change = document?.action ?? (parsed ? newDraft(p.books, day, parsed) : undefined);
        if (change) {
          if (p.busy) return report("Finish the current save first.");
          const action: ChatAction = {
            ...change,
            company: p.books.company.id,
            revision: p.books.revision,
            day,
          };
          if (mayRun(action, permission)) return applyAction(action, q);
          show(undefined);
          setPending({ question: q, action });
          return;
        }
        const answer = localPayment
          ? paymentReply(paymentText, day, p.books)
          : localExpense
            ? expenseReply(q, day, p.books.vouchers)
            : parsed
              ? draftReply(p, parsed.draft, false, parsed.quote)
              : !attachment && activeScope === "none"
                ? localAnswer(q, p.books, day)
                : undefined;
        if (answer) return appendLocal(q, answer);
      } catch (error) {
        report(error instanceof Error ? error.message : "Check the entry details.");
        return;
      }
    }
    if (loading) return;
    if (!provider || !model) {
      show("models");
      return;
    }
    if (
      !approved &&
      (attachment || activeScope !== "none" || (cloud && !consent.current.has(consentKey)))
    ) {
      show({ question: q, destination: consentKey, preview: prompt(q) });
      return;
    }
    if (choice !== thread.choice) chats.change((t) => ({ ...t, choice }));
    if (approved && !attachment && activeScope === "none") consent.current.add(consentKey);
    show(undefined);
    setPick(undefined);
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
      // Exclude the answer from future prompts, even when it quotes the excerpt.
      ...(attachment
        ? { attachment: [file?.name, pick && "Page selection"].filter(Boolean).join(" · ") }
        : {}),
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
              text: await session.prompt(ravenInstruction + "\n" + prompt(q), { signal }),
              links: [],
            };
          } finally {
            session.destroy();
          }
        }
      } else {
        const result = await sendChat({ ...choice, prompt: prompt(q), draft }, signal);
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
    setPick(undefined);
    override(undefined);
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
      {visible && chooser && (
        <ChatSources
          books={p.books}
          close={() => chooseSource(false)}
          select={(question) => {
            set(question);
            setScope("none");
            setPick(undefined);
            report("");
            chooseSource(false);
            const field = input.current;
            requestAnimationFrame(() => field?.focus({ preventScroll: true }));
          }}
          open={(route) => {
            chooseSource(false);
            follow(route);
            if (matchMedia("(max-width: 1020px)").matches) close();
          }}
        />
      )}
      {visible && pending && (
        <Modal title={pending.action.title} close={() => setPending(undefined)}>
          <p className="mb-2 text-xs text-muted-foreground">
            {p.books.company.name} · {permissionLabel}
          </p>
          <p className="text-sm leading-6 whitespace-pre-line wrap-anywhere">
            {pending.action.detail}
          </p>
          {!canApply(pending.action, p.books, today()) && (
            <p role="alert" className="mt-2 text-sm text-loss">
              Books or dates changed. Cancel and send the request again.
            </p>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="outline" data-initial-focus onClick={() => setPending(undefined)}>
              Cancel
            </Button>
            <Button
              disabled={p.busy || !canApply(pending.action, p.books, today())}
              onClick={() => void applyAction(pending.action, pending.question)}
            >
              {pending.action.button}
            </Button>
          </div>
        </Modal>
      )}
      <header className="aa-toolbar" data-chat-header>
        <div className="aa-thread-heading">
          {renaming ? (
            <input
              aria-label="Thread title"
              autoFocus
              maxLength={80}
              defaultValue={thread.title}
              className="min-w-0 flex-1 rounded-sm bg-transparent text-sm"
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
                title={thread.title}
                aria-label={"Thread actions for " + thread.title}
                className="aa-title"
              >
                <span className="truncate" dir="auto">
                  {thread.title}
                </span>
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
        <ChatGuide go={follow} />
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label="Chat history"
          title="Chat history"
          onClick={history}
        >
          <History size={16} />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          title="New chat"
          aria-label="Start new conversation"
          disabled={working}
          onClick={newChat}
        >
          <SquarePen size={16} />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          title="Close chat"
          aria-label="Close chat"
          onClick={close}
        >
          <X size={17} />
        </Button>
      </header>
      {!working && !turns.length && (
        <div className="chat-start">
          <div className="chat-context">{p.books.company.name}</div>
          <h2>How can I help?</h2>
          <div className="chat-ideas">
            <button onClick={startDraft}>
              <FilePlus2 /> Draft a sales invoice <ArrowUpRight />
            </button>
            <button onClick={() => chooseSource(true)}>
              <FileCheck2 /> Invoice from a quotation <ArrowUpRight />
            </button>
            <button onClick={startExpense}>
              <ScrollText /> Draft an expense <ArrowUpRight />
            </button>
            <button onClick={() => startPayment(true)}>
              <ReceiptText /> Draft a receipt <ArrowUpRight />
            </button>
            <button onClick={() => startPayment(false)}>
              <Wallet /> Draft a supplier payment <ArrowUpRight />
            </button>
            <button onClick={() => follow({ page: "quotations", create: true })}>
              <FileCheck2 /> Create a quotation <ArrowUpRight />
            </button>
            <button
              onClick={() => {
                setPick(undefined);
                set(questions[0]!);
                setScope("none");
                input.current?.focus();
              }}
            >
              <Wallet /> Review outstanding payments <ArrowUpRight />
            </button>
            <button onClick={() => follow({ page: "template" })}>
              <Palette /> Match an invoice style <ArrowUpRight />
            </button>
          </div>
          <p>You control what gets shared. Local actions work without a model.</p>
        </div>
      )}
      <ChatTimeline
        {...{ turns, waiting, visible }}
        follow={review}
        revision={p.books.revision}
        edit={(t) => {
          const replace = () => {
            setPick(undefined);
            set(t.question);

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
        {composerWarning && <p role="status">{composerWarning}</p>}
        {activeScope !== "none" && (
          <button
            className="chat-attached"
            disabled={working}
            onClick={() => setScope("none")}
            aria-label="Remove attached records"
          >
            <Database size={12} />
            {scopes[activeScope]} <X size={12} />
          </button>
        )}
        <ComposerSurface.Shell>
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
                    <button disabled={draft} onClick={() => show("records")}>
                      <Database size={15} />
                      Choose accounting records
                    </button>
                    <div className="aa-starters">
                      {starters.map(({ icon: Icon, name, q }) => (
                        <button
                          key={name}
                          onClick={() => {
                            setPick(undefined);
                            show(undefined);
                            set(q);
                            setScope("none");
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
                      <button
                        onClick={() => {
                          show(undefined);
                          chooseSource(true);
                        }}
                      >
                        <FileCheck2 size={16} />
                        <span>Convert a quote or order</span>
                        <ArrowUpRight size={14} />
                      </button>
                      <button onClick={startExpense}>
                        <ScrollText size={16} />
                        <span>Draft an expense</span>
                        <ArrowUpRight size={14} />
                      </button>
                      <button onClick={() => startPayment(true)}>
                        <ReceiptText size={16} />
                        <span>Draft a receipt</span>
                        <ArrowUpRight size={14} />
                      </button>
                      <button onClick={() => startPayment(false)}>
                        <Wallet size={16} />
                        <span>Draft a supplier payment</span>
                        <ArrowUpRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
                {menu === "models" && (
                  <ModelMenu
                    providers={all}
                    choice={choice}
                    defaultChoice={defaultChoice}
                    loading={loading}
                    settings={() => {
                      show(undefined);
                      follow({ page: "settings", section: "providers" });
                      if (matchMedia("(max-width: 1020px)").matches) close();
                    }}
                    pick={(value) => {
                      if (choice.provider !== value.provider) {
                        setScope("none");
                        consent.current.clear();
                      }
                      override(value);
                      if (turns.length) chats.change((t) => ({ ...t, choice: value }));
                    }}
                    close={() => {
                      show(undefined);
                      input.current?.focus();
                    }}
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
                {pick && <PickPreview pick={pick} remove={() => setPick(undefined)} />}
                {outdated && (
                  <p role="status">
                    Books changed. Remove this selection or pick the figure again before sending.
                  </p>
                )}
                {(!draft || localEntry) && file && (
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
                {/^\/?invoice$/i.test(text.trim()) && !fileError && (
                  <p className="aa-expense-hint">
                    Try “Invoice Acme for 2 × Chairs at 900 + 18% GST local” or “Invoice from
                    QT-00001”.
                  </p>
                )}
                {text.trim().toLowerCase() === "/expense" && !fileError && (
                  <p className="aa-expense-hint">Try “/expense {expenseExample}”</p>
                )}
                {/^\/(receipt|payment)$/i.test(text.trim()) && !fileError && (
                  <p className="aa-expense-hint">
                    Try “{text.trim()} ₹1,250 for {exampleNumber} by UPI today”. Use the Raven
                    document number.
                  </p>
                )}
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
                  aria-label={
                    localEntry ? "Describe the " + entryName.toLowerCase() : "Ask about your books"
                  }
                  placeholder={
                    expense
                      ? expenseExample
                      : draft
                        ? "Invoice Acme for 2 × Chairs at 900 + 18% GST"
                        : "Ask about your books…"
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
                    title="Attach a file or choose records"
                    className="rt-plus"
                    disabled={working || localEntry}
                    aria-expanded={menu === "add"}
                    aria-label="Add to chat"
                    onClick={() => show(menu === "add" ? undefined : "add")}
                  >
                    <Plus size={18} />
                  </ComposerControl>
                  {visible && !draft && !working && !confirming && !localEntry && (
                    <PickContext
                      key={p.route.page}
                      page={p.route.page}
                      onPickingChange={onPickingChange}
                      start={() => show(undefined)}
                      finish={(item) => {
                        if (item) setPick({ ...item, revision: p.books.revision });
                        show(undefined);
                        const field = input.current;
                        requestAnimationFrame(() => field?.focus({ preventScroll: true }));
                      }}
                    />
                  )}
                  {localEntry && (
                    <span className="aa-expense-local" role="status">
                      <ScrollText size={15} /> {entryName} · On this PC
                    </span>
                  )}
                  <div className="rt-actions" data-chat-composer-footer-controls="true">
                    <ActionMenu
                      onOpenChange={(open) => {
                        if (open) show(undefined);
                      }}
                    >
                      <MenuTrigger
                        disabled={working}
                        aria-label={"Chat permissions · " + permissionLabel}
                        render={
                          <ComposerControl className="aa-mode" data-permission={permission} />
                        }
                      >
                        <ShieldCheck />
                        <span data-composer-control-label="">{permissionLabel}</span>
                        <ChevronDown className="size-3" />
                      </MenuTrigger>
                      <MenuPopup
                        className="rt-pop aa-permissions"
                        side="top"
                        align="start"
                        finalFocus={input}
                      >
                        {permissions.map((option) => (
                          <MenuItem
                            key={option.id}
                            aria-label={option.label}
                            aria-description={option.detail}
                            onClick={() => {
                              if (option.id === permission) return;
                              if (option.id === "supervised") return setPermission("supervised");
                              request({
                                title: "Use " + option.label + "?",
                                description:
                                  "For this conversation in " +
                                  p.books.company.name +
                                  ", Raven can " +
                                  (option.id === "edits"
                                    ? "save fully specified drafts"
                                    : "save fully specified drafts and convert eligible quotes and orders by number") +
                                  (option.id === "full"
                                    ? ", mark quotations sent or accepted and confirm purchase orders"
                                    : "") +
                                  " without asking again.\n\nOnly your direct requests can do this. Posting, sharing and ambiguous matches still require review. Switching threads or reloading resets permissions.",
                                action: "Use " + option.label,
                                onConfirm: () => setPermission(option.id),
                              });
                            }}
                          >
                            <span>
                              <strong>{option.label}</strong>
                              <small>{option.detail}</small>
                            </span>
                            {permission === option.id && <Check className="ml-auto" />}
                          </MenuItem>
                        ))}
                        <p>Posting and sharing records always require review.</p>
                      </MenuPopup>
                    </ActionMenu>
                    {!localEntry && (
                      <ComposerControl
                        aria-label="Choose provider and model"
                        className="aa-model"
                        aria-keyshortcuts="Control+Shift+M Meta+Shift+M"
                        aria-expanded={menu === "models"}
                        disabled={working}
                        onClick={() => show(menu === "models" ? undefined : "models")}
                        aria-description={label}
                        title={model ? label : "Choose a model or open AI settings"}
                      >
                        {provider && model && <ProviderMark kind={provider.kind} />}
                        <span data-chat-provider-model-picker-label>
                          {model?.name ?? (loading ? "Loading…" : "Select model")}
                        </span>
                        {model && provider?.account && <small dir="auto">{provider.account}</small>}
                        <ChevronDown className="size-3" />
                      </ComposerControl>
                    )}
                  </div>
                  {savingLocal ? (
                    <span role="status" className="text-xs">
                      Saving…
                    </span>
                  ) : working ? (
                    <button
                      className="aa-send"
                      aria-label="Stop response"
                      onClick={() => controller.current?.abort()}
                    >
                      <Square size={12} fill="currentColor" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="aa-send"
                      disabled={!text.trim() || (!localEntry && loading) || !!outdated}
                      onClick={() => void ask(text)}
                      aria-label={
                        localEntry ? "Prepare " + entryName.toLowerCase() : "Ask question"
                      }
                    >
                      <ArrowUp size={17} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </ComposerSurface.Host>
        </ComposerSurface.Shell>
      </div>
      {confirming && (
        <Modal
          title={model && provider ? "Send to " + provider.name + "?" : "Model unavailable"}
          close={() => show(undefined)}
          wide
        >
          {model && (
            <p className="font-medium [overflow-wrap:anywhere]">
              {label} · {cloud ? "Cloud" : "On this PC"}
            </p>
          )}
          <p className="my-3 text-[13px] text-muted-foreground">
            {cloud && "This uses your provider quota. "}Review the message and any attached data. Up
            to four recent exchanges with this account and context can be included in follow-ups.
            You’ll review each attachment. After you approve a message without attachments, you can
            send more to this model in this chat without another prompt.{" "}
            {attachment && "Attachment contents stay out of history, but answers may quote them."}
          </p>
          {reviewChanged && (
            <p role="alert" className="mb-3 text-sm text-loss">
              The model or attached data changed. Cancel and review the message again.
            </p>
          )}
          <pre className="max-h-64 overflow-y-auto rounded-xl bg-quiet p-4 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
            {confirming.preview}
          </pre>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => show(undefined)}>
              Cancel
            </Button>
            <Button
              disabled={loading || reviewChanged}
              onClick={() => void ask(confirming.question, true)}
            >
              Send to {provider?.name ?? "provider"}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
