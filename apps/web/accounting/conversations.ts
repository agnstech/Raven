import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  trialBalance,
  formatPaise,
  invoiceSummary,
  netTotal,
  outstanding,
} from "./financialStatements";
import { appliedAdvance } from "./advances";
import { stockBalances } from "./inventory";
import { cashContext, type Reply } from "./answers";
import { initialSelection, type Selection } from "./chat";
import { today, money, type Books, type Invoice, type Route } from "./books";
import { status, useConfirmation } from "./Common";

export type Scope = "none" | "totals" | "open" | "document";
export const scopes = {
  none: "No records",
  totals: "Business totals",
  open: "Open documents",
  document: "Current document",
};
export interface Turn {
  activity?: import("./ChatActivity").Activity;
  id: string;
  question: string;
  answer: Reply;
  revision: number;
  via: string;
  provider: string;
  scope: Scope;
  error?: boolean;
  incompleteLinks?: boolean;
  attachment?: string;
  documentId?: string;
  invoiceMode?: boolean;
  createdAt?: number;
}
export interface Thread {
  id: string;
  title: string;
  turns: Turn[];
  choice: Selection;
}
export interface Store {
  current: string;
  threads: Thread[];
}
export function chatId() {
  if (typeof crypto.randomUUID !== "function")
    return crypto.getRandomValues(new Uint32Array(4)).join("-");
  // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- This identifier stays in the local browser.
  return crypto.randomUUID();
}
function empty(choice: Selection = initialSelection): Thread {
  return { id: chatId(), title: "New thread", turns: [], choice };
}
interface HistoryRead {
  store: Store;
  raw: string | null | undefined;
  recovered?: boolean;
  warning?: string;
}

export function readHistory(key: string): HistoryRead {
  const t = empty();
  const store = { current: t.id, threads: [t] };
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return {
      store,
      raw: undefined,
      warning: "Cannot access browser storage. New messages are temporary.",
    };
  }
  if (raw === null) return { store, raw };
  const unreadable = {
    store,
    raw,
    recovered: true,
    warning: "Started a new chat. Your unreadable history is preserved in this browser.",
  };
  let data: Store;
  try {
    data = JSON.parse(raw);
  } catch {
    return unreadable;
  }
  if (!Array.isArray(data?.threads)) return unreadable;
  if (!data.threads.length) return { store: { ...data, ...store }, raw };

  let recovered = false;
  const threads: Thread[] = [];
  const threadIds = new Set<string>();
  for (const thread of data.threads) {
    if (typeof thread?.id !== "string" || !Array.isArray(thread.turns)) {
      recovered = true;
      continue;
    }
    const threadId = thread.id && !threadIds.has(thread.id) ? thread.id : chatId();
    if (threadId !== thread.id) recovered = true;
    threadIds.add(threadId);
    const choice = thread.choice;
    const validChoice =
      typeof choice?.provider === "string" &&
      typeof choice.model === "string" &&
      typeof choice.effort === "string";
    if (!validChoice || typeof thread.title !== "string") recovered = true;
    const turns: Turn[] = [];
    const turnIds = new Set<string>();
    for (const turn of thread.turns) {
      if (
        typeof turn?.id !== "string" ||
        typeof turn.question !== "string" ||
        typeof turn.answer?.text !== "string"
      ) {
        recovered = true;
        continue;
      }
      const original = turn.answer.links;
      const links = Array.isArray(original)
        ? original.filter(
            (link) => typeof link?.label === "string" && typeof link.route?.page === "string",
          )
        : [];
      const id = turn.id && !turnIds.has(turn.id) ? turn.id : chatId();
      turnIds.add(id);
      const badVia = turn.via !== undefined && typeof turn.via !== "string";
      const badAttachment =
        turn.attachment !== undefined &&
        (typeof turn.attachment !== "string" || !turn.attachment.trim());
      const badReminder =
        turn.answer.reminder !== undefined && typeof turn.answer.reminder !== "string";
      const badDate =
        turn.createdAt !== undefined &&
        (!Number.isFinite(turn.createdAt) || !Number.isFinite(new Date(turn.createdAt).getTime()));
      if (
        id !== turn.id ||
        badVia ||
        badAttachment ||
        badReminder ||
        badDate ||
        !Array.isArray(original) ||
        original.length !== links.length
      ) {
        recovered = true;
        // A damaged attachment marker or link must never put a private turn back in a prompt.
        const restored = { ...turn, id, incompleteLinks: true, answer: { ...turn.answer, links } };
        if (badVia) restored.via = "";
        if (badAttachment) delete restored.attachment;
        if (badReminder) delete restored.answer.reminder;
        if (badDate) delete restored.createdAt;
        turns.push(restored);
      } else turns.push(turn);
    }
    if (thread.turns.length && !turns.length) continue;
    threads.push({
      ...thread,
      id: threadId,
      turns,
      title:
        typeof thread.title === "string"
          ? thread.title
          : turns[0]?.question.slice(0, 64) || "New thread",
      choice: validChoice
        ? choice
        : {
            provider: typeof choice?.provider === "string" ? choice.provider : "",
            model: typeof choice?.model === "string" ? choice.model : "",
            effort: typeof choice?.effort === "string" ? choice.effort : "",
          },
    });
  }
  if (!threads.length) return unreadable;
  const current = threads.some((x) => x.id === data.current) ? data.current : threads[0]!.id;
  return {
    store: { ...data, threads, current },
    raw,
    recovered,
    warning: recovered
      ? "Some chat history could not be restored. The original is preserved in this browser."
      : "",
  };
}

export function saveHistory(key: string, previous: HistoryRead, store: Store): HistoryRead {
  if (previous.raw === undefined || (previous.recovered && previous.store === store))
    return previous;
  try {
    const raw = JSON.stringify(store);
    if (raw === previous.raw) return previous;
    if (localStorage.getItem(key) !== previous.raw) {
      return {
        ...previous,
        warning:
          "Another tab changed chat history. Copy unsaved messages and reload to continue saving.",
      };
    }
    if (previous.recovered && previous.raw !== null) {
      let backup = key + ".recovery";
      let index = 1;
      let existing = localStorage.getItem(backup);
      while (existing !== null && existing !== previous.raw) {
        backup = key + ".recovery." + ++index;
        existing = localStorage.getItem(backup);
      }
      if (existing === null) localStorage.setItem(backup, previous.raw);
    }
    localStorage.setItem(key, raw);
    return {
      store,
      raw,
      warning: previous.recovered
        ? "Some chat history could not be restored. The original was backed up in this browser."
        : "",
    };
  } catch (error) {
    return {
      ...previous,
      warning:
        error instanceof DOMException && error.name === "QuotaExceededError"
          ? "Browser storage is full. New chat messages are temporary. Free space to continue saving."
          : "Cannot save chat history in this browser. New messages are temporary.",
    };
  }
}
export function startConversation(store: Store, thread: Thread): Store {
  // Blank threads may hold drafts in other tabs. Only explicit deletion can
  // remove their shared IDs. The sidebar hides blanks without a local draft.
  return { ...store, current: thread.id, threads: [thread, ...store.threads] };
}
function readDraft(key: string) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null");
    if (typeof value?.draft === "string") {
      return { draft: value.draft as string, invoiceMode: value.invoiceMode === true };
    }
  } catch {
    // Drafts are optional and are never recovered from a different thread.
  }
  return { draft: "", invoiceMode: false };
}
export function useConversations(company: string) {
  const { request, dialog: removeDialog } = useConfirmation();
  const key = "aara.chat.v2." + company;
  const [initial] = useState(() => readHistory(key));
  const lastSaved = useRef(initial);
  const [store, set] = useState(initial.store);
  const [warning, warn] = useState(initial.warning ?? "");
  const [draftWarning, warnDraft] = useState("");
  const current = store.threads.find((t) => t.id === store.current)!;
  const draftPrefix = key + ".draft.";
  const draftKey = draftPrefix + current.id;
  const restored = useMemo(() => readDraft(draftKey), [draftKey]);
  function getDraft(id: string) {
    return readDraft(draftPrefix + id).draft;
  }
  const saveDraft = useCallback(
    (draft: string, invoiceMode: boolean) => {
      try {
        if (draft || invoiceMode) {
          sessionStorage.setItem(draftKey, JSON.stringify({ draft, invoiceMode }));
          // The first draft is an edit too. Persist the recovered thread ID so a
          // reload can reconnect this tab's draft after the original is backed up.
          if (lastSaved.current.recovered) set((current) => ({ ...current }));
        } else sessionStorage.removeItem(draftKey);
        warnDraft("");
      } catch {
        warnDraft("This tab cannot save your unsent draft. Copy it before leaving.");
      }
    },
    [draftKey],
  );
  useEffect(() => {
    const saved = saveHistory(key, lastSaved.current, store);
    lastSaved.current = saved;
    queueMicrotask(() => warn(saved.warning ?? ""));
  }, [key, store]);
  function select(id: string) {
    set((prev) => (prev.threads.some((t) => t.id === id) ? { ...prev, current: id } : prev));
  }
  function create() {
    const thread = empty(current.choice);
    set((prev) => startConversation(prev, thread));
  }
  function change(f: (t: Thread) => Thread, id = current.id) {
    set((prev) => ({ ...prev, threads: prev.threads.map((t) => (t.id === id ? f(t) : t)) }));
  }
  function append(turn: Turn) {
    set((prev) => {
      const target = prev.threads.find((t) => t.id === current.id);
      if (!target) return prev;
      const updated = {
        ...target,
        title:
          target.turns.length || target.title !== "New thread"
            ? target.title
            : turn.question.slice(0, 64),
        turns: [...target.turns, turn],
      };
      return { ...prev, threads: [updated, ...prev.threads.filter((t) => t !== target)] };
    });
  }
  function remove(id: string) {
    const thread = store.threads.find((t) => t.id === id);
    if (!thread) return;
    request({
      title: "Delete conversation?",
      description: `This removes “${thread.title}” and its draft from this browser. Your accounting records stay unchanged.`,
      action: "Delete conversation",
      destructive: true,
      onConfirm: () => removeConfirmed(id),
    });
  }
  function removeConfirmed(id: string) {
    try {
      sessionStorage.removeItem(draftPrefix + id);
    } catch {
      warnDraft("This browser cannot clear the draft. Close this tab to discard it.");
    }
    const replacement = empty(current.choice);
    set((prev) => {
      const threads = prev.threads.filter((t) => t.id !== id);
      if (!threads.length) threads.push(replacement);
      return { threads, current: id === prev.current ? threads[0]!.id : prev.current };
    });
  }
  return {
    current,
    threads: store.threads,
    change,
    append,
    select,
    create,
    remove,
    removeDialog,
    warning: warning || draftWarning,
    ...restored,
    getDraft,
    saveDraft,
  };
}
export type Conversations = ReturnType<typeof useConversations>;
const settlementBasis = "Paid combines direct payments and applied advances.";
function documentPayments(books: Books, invoice: Invoice) {
  const advance = appliedAdvance(books, invoice.id);
  return {
    paid: money(invoice.paid),
    directPayments: money(invoice.paid - advance),
    advanceApplied: money(advance),
  };
}
export function contextFor(scope: Scope, books: Books, route: Route) {
  if (scope === "none") return "";
  const rows = books.invoices.filter((d) => d.status === "issued");
  if (scope === "document") {
    if (route.page !== "invoice") return "";
    const d = books.invoices.find((i) => i.id === route.id);
    if (!d) return "";
    const noteTax = books.notes.reduce(
      (sum, note) => sum + (note.invoiceId === d.id && !note.reversed ? note.tax : 0),
      0,
    );
    return JSON.stringify(
      {
        kind: d.kind,
        number: d.number,
        contact: d.party.name,
        date: d.date,
        due: d.dueDate,
        status: d.status,
        total: money(d.total),
        tax: money(d.tax),
        ...documentPayments(books, d),
        ...(d.status === "issued"
          ? {
              paymentStatus: status(d),
              settlementBasis,
              noteKind: d.kind === "sale" ? "credit" : "debit",
              credited: money(d.credited ?? 0),
              netTotal: money(netTotal(d)),
              netTax: money(d.tax - noteTax),
            }
          : {}),
        outstanding: money(outstanding(d)),
      },
      null,
      2,
    );
  }
  const asOf = today();
  const sales = invoiceSummary(
    rows.filter((i) => i.kind === "sale"),
    asOf,
  );
  const bills = invoiceSummary(
    rows.filter((i) => i.kind === "purchase"),
    asOf,
  );
  const balances = trialBalance(books.postings, { from: "", to: "" }, true);
  const inventory = Array.from(stockBalances(books).values());
  const open = rows
    .filter((i) => outstanding(i) > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return JSON.stringify(
    {
      asOf,
      period: "All recorded activity",
      salesIncludingTax: money(sales.net),
      purchasesIncludingTax: money(bills.net),
      salesCreditNotesIncludingTax: money(sales.credited),
      purchaseDebitNotesIncludingTax: money(bills.credited),
      totalsBasis: "Sales and purchases are net of active notes. Notes do not move cash.",
      receivable: money(sales.open),
      payable: money(bills.open),
      ...cashContext(books),
      cashLedgerBalance: formatPaise(balances.get("Cash")?.closing ?? 0n),
      bankLedgerBalance: formatPaise(balances.get("Bank")?.closing ?? 0n),
      expenses: formatPaise(balances.get("Expenses")?.closing ?? 0n),
      otherIncome: formatPaise(-(balances.get("Other income")?.closing ?? 0n)),
      stockItems: inventory.length,
      atOrBelowReorder: inventory.filter((b) => b.onHand <= b.item.reorderLevel).length,
      overdueReceivable: money(sales.overdue),
      overduePayable: money(bills.overdue),
      openCount: open.length,
      ...(scope === "open"
        ? {
            settlementBasis,
            earliest20: open.slice(0, 20).map((i) => ({
              number: i.number,
              contact: i.party.name,
              kind: i.kind,
              due: i.dueDate,
              ...documentPayments(books, i),
              credited: money(i.credited ?? 0),
              balance: money(outstanding(i)),
            })),
          }
        : {}),
    },
    null,
    2,
  );
}
export function promptFor(
  thread: Thread,
  question: string,
  revision: number,
  scope: Scope,
  context: string,
  documentId?: string,
) {
  const previous = thread.turns
    .filter(
      (t) =>
        !t.error &&
        !t.incompleteLinks &&
        !t.attachment &&
        t.provider !== "offline" &&
        !t.invoiceMode &&
        // Older suggestions can still have links even without draft metadata.
        !t.answer.links.some(
          ({ route }) =>
            route.page === "compose" ||
            (route.page === "vouchers" && !!route.expense) ||
            (route.page === "invoice" && !!route.payment),
        ) &&
        (scope !== "document" || (!!documentId && t.documentId === documentId)) &&
        t.provider === thread.choice.provider &&
        t.scope === scope &&
        t.revision === revision,
    )
    .slice(-4)
    .map((t) => ({ question: t.question.slice(0, 1000), answer: t.answer.text.slice(0, 1800) }));
  return (
    (previous.length ? "Recent exchanges\n" + JSON.stringify(previous) + "\n" : "") +
    (context ? "Records\n" + context + "\n" : "") +
    "Question\n" +
    question
  );
}
