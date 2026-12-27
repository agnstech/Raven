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
  FileUp,
  CalendarCheck,
  ArrowUp,
  Square,
} from "lucide-react";
import { CaptureBill } from "./PurchaseCapture.tsx";
import { ChatPermissions, permissionIcons } from "./ChatPermissions";
import {
  startWork,
  finishWork,
  localStep,
  saveStep,
  type Activity,
  type Running,
} from "./ChatActivity";
import ChatSidebar from "./ChatSidebar";
import { Menu as ActionMenu, MenuTrigger, MenuPopup, MenuItem } from "~/components/ui/menu";
import { ChatTimeline } from "./ChatTimeline";
import { InvoiceStyleGuide, type Style } from "./InvoiceStyleGuide";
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
  multipleLines,
  newDraft,
  paymentCommand,
  permissions,
  resolveProposal,
  savedAction,
  type ChatAction,
  type Permission,
} from "./chatActions";
import { ChatSources } from "./ChatSources";
import { expenseExample, expenseReply, isExpenseCommand } from "./expenseDraft";
import { isPaymentCommand, paymentReply, reviewPayment } from "./paymentDraft";
import { prepareExpense } from "./voucherDraftStore";
import type { Selection, ChatRequest } from "./chat";
import { agentInstruction, agentAnswer, type Proposal } from "./agent";
import { ravenInstruction } from "./ravenGuide";
import { ChatGuide } from "./GuideDialog";
import { questions, draftReply, type Reply } from "./answers";
import { today, money, type ScreenProps, type Route } from "./books";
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
  applyInvoiceStyle: (style: Style) => boolean;
  p: ScreenProps;
  follow: (route: Route) => void;
  visible: boolean;
  onPickingChange?: (picking: boolean) => void;
  chats: Conversations;
  close: () => void;
};
type Menu =
  | "add"
  | "commands"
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
function wantsInvoiceDesign(question: string) {
  return (
    /^(?:design with ai|invoice designer|\/style)[.!?]*$/i.test(question.trim()) ||
    /\b(?:design|redesign|restyle|style|customi[sz]e) (?:\w+ ){0,3}invoices?\b/i.test(question) ||
    /\binvoice (?:style|designer|layout|template|format)\b/i.test(question) ||
    /\binvoice design(?:[.!?]*$| (?:with|from|like|based|to|using)\b)/i.test(question.trim()) ||
    /\binvoices?\b.{0,35}\b(?:look like|match this|match the reference)\b/i.test(question)
  );
}
const starters = [
  { icon: FilePlus2, name: "Sales invoice", q: "Invoice " },
  { icon: ScrollText, name: "Expense", q: "/expense " },
  { icon: ReceiptText, name: "Receipt", q: "/receipt " },
  { icon: Wallet, name: "Supplier payment", q: "/payment " },
  { icon: FileCheck2, name: "Convert quote or order", q: "/convert" },
  { icon: Palette, name: "Design an invoice", q: "/style" },
  { icon: FileUp, name: "Upload supplier bill", q: "/bill" },
  { icon: CalendarCheck, name: "Daily briefing", q: "What needs attention today?" },
  { icon: FileCheck2, name: "GST check", q: "Check GST this month" },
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
  applyInvoiceStyle,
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
  const [cursor, move] = useState(0);
  const shortcuts =
    menu === "commands"
      ? starters.filter((s) =>
          (s.name + " " + s.q).toLowerCase().includes(text.slice(1).toLowerCase()),
        )
      : [];
  const selectedShortcut = shortcuts[cursor];
  const list = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const addTools = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (menu === "commands") list.current?.children[cursor]?.scrollIntoView({ block: "nearest" });
    if (menu === "add")
      addTools.current
        ?.querySelector<HTMLButtonElement>("button:enabled")
        ?.focus({ preventScroll: true });
    if (menu === "records")
      composer.current
        ?.querySelector<HTMLElement>(".aa-options [aria-pressed=true]")
        ?.focus({ preventScroll: true });
  }, [menu, cursor]);
  function shortcut(q: string) {
    show(undefined);
    set("");
    report("");
    if (q === "/convert") chooseSource(true);
    else if (q === "/style") openInvoiceDesigner();
    else if (q === "/bill") chooseBill();
    else {
      set(q);
      input.current?.focus();
    }
  }
  const [scope, setScope] = useState<Scope>("none");
  const [permission, setPermission] = useState<Permission>("supervised");
  const ModeIcon = permissionIcons[permission];
  const [activity, setActivity] = useState<Running>();
  const [pending, setPending] = useState<{
    action: ChatAction;
    question: string;
    work: Activity;
    via?: string;
  }>();
  const [chooser, chooseSource] = useState(false);
  const [designing, setDesigning] = useState<string>();
  function openInvoiceDesigner(brief = "") {
    if (p.member) return;
    show(undefined);
    setDesigning(brief);
  }
  const saving = useRef(false);
  const [savingLocal, setSavingLocal] = useState(false);
  const permissionLabel = permissions.find((option) => option.id === permission)!.label;
  const upload = useRef<HTMLInputElement>(null);
  const billPicker = useRef<HTMLInputElement>(null);
  const [billFile, setBillFile] = useState<File>();
  function chooseBill() {
    show(undefined);
    billPicker.current?.click();
  }
  function uploadBill(files: FileList | null) {
    if (
      !files?.length ||
      p.member ||
      p.busy ||
      working ||
      pending ||
      billFile ||
      !visible ||
      document.querySelector("dialog[open]")
    )
      return;
    if (files.length !== 1) return report("Choose one supplier bill at a time.");
    if (file || pick || activeScope !== "none")
      return report("Remove the attached data before uploading a supplier bill.");
    report("");
    show(undefined);
    setBillFile(files[0]);
  }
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
  const designRequest = wantsInvoiceDesign(text);
  const draft =
    !designRequest &&
    !pick &&
    !file &&
    activeScope === "none" &&
    invoiceIntent(text) &&
    !multipleLines(text);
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
    if (typeof menu !== "string") return;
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
        if (menu === "add") addButton.current?.focus();
        else input.current?.focus();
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
  function appendLocal(
    question: string,
    answer: Reply,
    revision = p.books.revision,
    suggestedBy?: string,
    log?: Activity,
    keepDraft = false,
  ) {
    chats.append({
      // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Local chat message identity.
      id: crypto.randomUUID(),
      revision,
      createdAt: Date.now(),
      question,
      scope: "none",
      provider: "offline",
      via: suggestedBy ? "Suggested by " + suggestedBy + " · On this PC" : "On this PC",
      answer,
      activity:
        log ??
        finishWork({ started: requestStart.current, steps: [localStep(answer)], elapsed: 0 }),
      ...(log?.outcome ? { error: true } : {}),
    });
    if (!keepDraft) set("");
    report("");
    show(undefined);
  }
  const requestStart = useRef(0);
  function cancelAction() {
    if (!pending) return;
    appendLocal(
      pending.question,
      { text: "Cancelled before saving. No changes made.", links: [] },
      p.books.revision,
      pending.via,
      { ...pending.work, outcome: "stopped" },
      true,
    );
    setPending(undefined);
  }
  async function applyAction(
    action: ChatAction,
    question: string,
    previous: Activity,
    suggestedBy?: string,
  ) {
    if (saving.current) return;
    if (p.member || p.busy || !canApply(action, p.books, today())) {
      setPending(undefined);
      report("Books changed or another save is in progress. Check the request and try again.");
      return;
    }
    saving.current = true;
    setSavingLocal(true);
    const work = startWork(saveStep(action), previous);
    setActivity(work);
    wait(question);
    setPending(undefined);
    show(undefined);
    try {
      const next = await p.save(action.command);
      appendLocal(
        question,
        savedAction(action, next),
        next.revision,
        suggestedBy,
        finishWork(work),
      );
    } catch (error) {
      appendLocal(
        question,
        {
          text:
            error instanceof Error
              ? error.message
              : "Could not confirm the change. Check the register before retrying.",
          links: [],
        },
        p.books.revision,
        suggestedBy,
        finishWork(work, "failed"),
        true,
      );
    } finally {
      wait("");
      setActivity(undefined);
      saving.current = false;
      setSavingLocal(false);
    }
  }
  async function ask(raw: string, approved = false) {
    const q = raw.trim();
    if (outdated || working || pending || saving.current || p.member) return;
    if (!q || controller.current || (approved && (!confirming || reviewChanged))) return;
    requestStart.current = Date.now();
    if (
      !approved &&
      /^(?:\/bill|(?:upload|capture|import) (?:a |my )?(?:supplier |purchase )?bill)$/i.test(q)
    )
      return chooseBill();
    if (!approved && wantsInvoiceDesign(q) && !/^open invoice style[.]?$/i.test(q)) {
      if (pick || file || activeScope !== "none")
        return report(
          "Remove attachments and shared records first. Choose a reference in the invoice designer.",
        );
      if (q.length > 300) return report("Keep your design request to 300 characters or fewer.");
      return openInvoiceDesigner(q.replace(/^\/style\s*/i, ""));
    }
    const localExpense = isExpenseCommand(q);
    const paymentText = paymentCommand(q);
    const localPayment = isPaymentCommand(paymentText);
    const day = today();
    if (!approved) {
      try {
        const document = localDocumentAction(q, p.books, day);
        const parsed =
          !localExpense && !localPayment && !document && !multipleLines(q)
            ? lineRequest(q)
            : undefined;
        if (
          (localExpense || localPayment || document || parsed) &&
          (pick || file || activeScope !== "none")
        ) {
          report("Remove attachments and shared records to prepare this entry on this PC.");
          return;
        }
        if (document && "reply" in document)
          return appendLocal(
            q,
            document.reply,
            p.books.revision,
            undefined,
            finishWork({
              started: requestStart.current,
              steps: [
                document.reply.text === "Open this page in Raven."
                  ? "Find page in Raven"
                  : "Check document request",
              ],
              elapsed: 0,
            }),
          );
        const change = document?.action ?? (parsed ? newDraft(p.books, day, parsed) : undefined);
        if (change) {
          if (p.busy) return report("Finish the current save first.");
          const action: ChatAction = {
            ...change,
            company: p.books.company.id,
            revision: p.books.revision,
            day,
          };
          const work = finishWork({
            started: requestStart.current,
            steps: ["Check request against books"],
            elapsed: 0,
          });
          if (mayRun(action, permission)) return applyAction(action, q, work);
          show(undefined);
          setPending({ question: q, action, work });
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
    let work = startWork(draft ? "Extract sales invoice details" : "Ask " + provider.name);
    setActivity(work);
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
      if (provider.kind === "browser" && draft) {
        if (!device?.ready) throw new Error("Browser model unavailable.");
        answer = draftReply(p, await suggestInvoice(device.model, q, signal), true);
      } else {
        const agent = !draft && !attachment && activeScope === "none";
        let result: { text: string; proposal?: Proposal };
        if (provider.kind === "browser") {
          if (!device?.ready) throw new Error("Browser model unavailable.");
          const session = await device.model.create({ signal });
          try {
            const system = agent ? ravenInstruction + "\n" + agentInstruction : ravenInstruction;
            const output = await session.prompt(system + "\n" + prompt(q), { signal });
            result = agent ? agentAnswer(output) : { text: output };
          } finally {
            session.destroy();
          }
        } else result = await sendChat({ ...choice, prompt: prompt(q), draft, agent }, signal);
        if (ctrl.signal.aborted) return;
        if (agent && result.proposal) {
          work = startWork(
            result.proposal.tool === "lookup"
              ? "Look up records locally"
              : "Check suggested action locally",
            finishWork(work),
          );
          setActivity(work);
          const plan = resolveProposal(result.proposal, p.books, day);
          if ("action" in plan) {
            set(q);
            setPending({
              question: q,
              work: finishWork(work),
              action: {
                ...plan.action,
                review: true,
                company: p.books.company.id,
                revision: p.books.revision,
                day,
              },
              via: label,
            });
            return;
          }
          answer = plan.reply;
          // Lookups resolve against private books and must never be replayed to a model.
          meta.provider = "offline";
        } else if (draft) {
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
        chats.append({ ...meta, answer, activity: finishWork(work) });
        if (!draft) attach(undefined);
      }
    } catch (e) {
      if (!ctrl.signal.aborted)
        chats.append({
          ...meta,
          activity: finishWork(work, "failed"),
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
      if (ctrl.signal.aborted) {
        set(q);
        chats.append({
          ...meta,
          error: true,
          activity: finishWork(work, "stopped"),
          answer: { text: "Stopped. No changes made to your books.", links: [] },
        });
      }
      setActivity(undefined);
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
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          uploadBill(event.dataTransfer.files);
        }
      }}
    >
      {dialog}
      <input
        type="file"
        hidden
        ref={billPicker}
        aria-label="Upload supplier bill"
        accept=".pdf,.png,.jpg,.jpeg,.xlsx,.csv"
        onChange={(event) => {
          uploadBill(event.target.files);
          event.target.value = "";
        }}
      />
      {billFile && !p.member && (
        <CaptureBill
          {...p}
          chatUpload={{
            file: billFile,
            automatic: permission === "auto" || permission === "full",
            close: () => setBillFile(undefined),
            saved: (next, expected, source, automatic, elapsed) => {
              const bill = next.invoices.findLast(
                (doc) =>
                  doc.kind === "purchase" &&
                  doc.status === "draft" &&
                  doc.partyId === expected.partyId &&
                  doc.reference === expected.reference &&
                  doc.date === expected.date,
              );
              if (!bill || p.books.invoices.some((doc) => doc.id === bill.id)) {
                report("Check Purchases to confirm the saved draft.");
                setBillFile(undefined);
                return;
              }
              appendLocal(
                "Upload supplier bill",
                {
                  text:
                    (automatic ? "Saved automatically" : "Saved after review") +
                    " · " +
                    bill.party.name +
                    " · " +
                    bill.reference +
                    "\n" +
                    bill.items.length +
                    " line" +
                    (bill.items.length === 1 ? "" : "s") +
                    " · GST " +
                    money(bill.tax) +
                    " · Total " +
                    money(bill.total) +
                    "\nDraft only. Stock and ledger unchanged.",
                  links: [
                    {
                      label: "Review bill",
                      route: { page: "compose", kind: "purchase", id: bill.id },
                    },
                    { label: "Purchases", route: { page: "purchases" } },
                  ],
                },
                next.revision,
                undefined,
                {
                  steps: [
                    source === "Spreadsheet"
                      ? "Read spreadsheet locally"
                      : source === "Image"
                        ? "Extract bill with approved model"
                        : "Review bill manually",
                    "Check supplier, duplicate reference and totals",
                    "Save purchase bill draft",
                  ],
                  elapsed,
                },
                true,
              );
              if (
                /^(?:\/bill|(?:upload|capture|import) (?:a |my )?(?:supplier |purchase )?bill)$/i.test(
                  text.trim(),
                )
              )
                set("");
              setBillFile(undefined);
            },
          }}
        />
      )}
      {visible && designing !== undefined && !p.member && (
        <Modal title="Design an invoice with Raven" close={() => setDesigning(undefined)} wide>
          <InvoiceStyleGuide
            initialBrief={designing}
            busy={p.busy}
            apply={(style) => {
              if (applyInvoiceStyle(style)) {
                if (designing || text.trim() === "/style") set("");
                setDesigning(undefined);
              }
            }}
          />
        </Modal>
      )}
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
        <Modal title={pending.action.title} close={cancelAction}>
          <p className="mb-2 text-xs text-muted-foreground">
            {p.books.company.name} ·{" "}
            {pending.via ? "Suggested by " + pending.via + " · Review required" : permissionLabel}
          </p>
          <div className="mb-2 text-xs text-muted-foreground">
            Awaiting approval · {pending.work.steps.join(" → ")}
          </div>
          <p className="max-h-[45vh] overflow-y-auto text-sm leading-6 whitespace-pre-line wrap-anywhere">
            {pending.action.detail}
          </p>
          {!canApply(pending.action, p.books, today()) && (
            <p role="alert" className="mt-2 text-sm text-loss">
              Books or dates changed. Cancel and send the request again.
            </p>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="outline" data-initial-focus onClick={cancelAction}>
              Cancel
            </Button>
            <Button
              disabled={p.busy || !canApply(pending.action, p.books, today())}
              onClick={() =>
                void applyAction(pending.action, pending.question, pending.work, pending.via)
              }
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
            <button onClick={chooseBill} disabled={p.busy}>
              <FileUp /> Upload a supplier bill <ArrowUpRight />
            </button>
            <button onClick={startDraft}>
              <FilePlus2 /> Draft a sales invoice <ArrowUpRight />
            </button>
            <button onClick={() => chooseSource(true)}>
              <FileCheck2 /> Invoice from a quotation <ArrowUpRight />
            </button>
            <button
              onClick={() => void ask("What needs attention today?")}
              disabled={!!text || !!file || !!pick || activeScope !== "none"}
            >
              <CalendarCheck /> Daily briefing <ArrowUpRight />
            </button>
            <button
              onClick={() => void ask("Check GST this month")}
              disabled={!!text || !!file || !!pick || activeScope !== "none"}
            >
              <ReceiptText /> Check GST this month <ArrowUpRight />
            </button>
            {!p.member && (
              <button onClick={() => openInvoiceDesigner()}>
                <Palette /> Design an invoice with AI <ArrowUpRight />
              </button>
            )}
          </div>
          <p>Drop a supplier bill here · PDF, image, Excel or CSV</p>
        </div>
      )}
      <ChatTimeline
        {...{ turns, waiting, visible, activity }}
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
                  <div
                    className="aa-picker rt-add"
                    ref={addTools}
                    role="toolbar"
                    aria-label="Add to chat"
                    onBlur={(e) => {
                      if (
                        e.relatedTarget &&
                        !e.currentTarget.contains(e.relatedTarget) &&
                        e.relatedTarget !== addButton.current
                      )
                        show(undefined);
                    }}
                    onKeyDown={(e) => {
                      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                      e.preventDefault();
                      const buttons = [
                        ...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
                      ];
                      const index = buttons.findIndex((b) => b === document.activeElement);
                      buttons[
                        e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? buttons.length - 1
                            : (index + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) %
                              buttons.length
                      ]?.focus();
                    }}
                  >
                    <button
                      aria-label="Upload supplier bill"
                      disabled={p.busy}
                      onClick={chooseBill}
                    >
                      <FileUp size={17} />
                    </button>
                    <button
                      aria-label="Attach CSV or text file"
                      disabled={draft}
                      onClick={() => {
                        show(undefined);
                        upload.current?.click();
                      }}
                    >
                      <Paperclip size={17} />
                    </button>
                    <button
                      aria-label="Choose accounting records"
                      disabled={draft}
                      onClick={() => show("records")}
                    >
                      <Database size={17} />
                    </button>
                  </div>
                )}
                {!!shortcuts.length && (
                  <div
                    ref={list}
                    className="aa-picker aa-shortcuts"
                    id="raven-shortcuts"
                    role="listbox"
                    aria-label="Chat shortcuts"
                  >
                    {shortcuts.map(({ icon: Icon, name, q }, i) => (
                      <button
                        key={q}
                        id={"raven-shortcut-" + i}
                        role="option"
                        aria-selected={i === cursor}
                        tabIndex={-1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => shortcut(q)}
                      >
                        <Icon size={15} />
                        {name}
                        {i === cursor && <kbd>Enter</kbd>}
                      </button>
                    ))}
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
                              input.current?.focus();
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
                  aria-controls={shortcuts.length ? "raven-shortcuts" : undefined}
                  aria-activedescendant={selectedShortcut ? "raven-shortcut-" + cursor : undefined}
                  disabled={working}
                  aria-label={
                    localEntry ? "Describe the " + entryName.toLowerCase() : "Ask about your books"
                  }
                  placeholder={
                    expense
                      ? expenseExample
                      : draft
                        ? "Invoice Acme for 2 × Chairs at 900 + 18% GST"
                        : "Ask about your books or type /"
                  }
                  rows={2}
                  maxLength={3000}
                  value={text}
                  onFocus={() => show(undefined)}
                  onChange={(e) => {
                    set(e.target.value);
                    move(0);
                    show(
                      !attachment && activeScope === "none" && /^\/[a-z]*$/i.test(e.target.value)
                        ? "commands"
                        : undefined,
                    );
                    report("");
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (shortcuts.length && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                      e.preventDefault();
                      move(
                        (cursor + (e.key === "ArrowUp" ? -1 : 1) + shortcuts.length) %
                          shortcuts.length,
                      );
                      return;
                    }
                    if (e.key === "Enter" && !e.shiftKey) {
                      if (selectedShortcut) {
                        e.preventDefault();
                        shortcut(selectedShortcut.q);
                        return;
                      }
                      e.preventDefault();
                      void ask(text);
                    }
                  }}
                />
                <div className="aa-controls" data-chat-composer-footer>
                  <ComposerControl
                    ref={addButton}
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
                        <ModeIcon />
                        <span data-composer-control-label="">{permissionLabel}</span>
                        <ChevronDown className="size-3" />
                      </MenuTrigger>
                      <MenuPopup
                        className="rt-pop aa-permissions"
                        side="top"
                        align="start"
                        finalFocus={input}
                      >
                        <ChatPermissions
                          value={permission}
                          change={(mode) => {
                            if (mode === permission) return;
                            if (mode === "supervised") return setPermission(mode);
                            const option = permissions.find((o) => o.id === mode)!;
                            request({
                              title: "Use " + option.label + "?",
                              description:
                                "In " +
                                p.books.company.name +
                                ", Raven can save complete sales and quotation drafts" +
                                (mode === "edits"
                                  ? ""
                                  : ", convert eligible quotes and orders and save matching single-sheet bill uploads as purchase drafts") +
                                (mode === "full"
                                  ? ", update quotation status and confirm orders"
                                  : "") +
                                " without asking again.\n\nImage drafts require a separate opt-in. Other model suggestions, posting and sharing still require review. Switching threads or reloading resets permissions.",
                              action: "Use " + option.label,
                              onConfirm: () => setPermission(mode),
                            });
                          }}
                        />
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
                      disabled={
                        !text.trim() || (!localEntry && !designRequest && loading) || !!outdated
                      }
                      onClick={() =>
                        selectedShortcut ? shortcut(selectedShortcut.q) : void ask(text)
                      }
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
