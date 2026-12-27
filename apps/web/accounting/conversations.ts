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
function empty(choice: Selection = initialSelection): Thread {
  // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- This identifier stays in the local browser.
  return { id: crypto.randomUUID(), title: "New thread", turns: [], choice };
}
function validThread(t: Thread) {
  return (
    typeof t?.id === "string" &&
    typeof t.title === "string" &&
    typeof t.choice?.provider === "string" &&
    typeof t.choice.model === "string" &&
    typeof t.choice.effort === "string" &&
    Array.isArray(t.turns) &&
    t.turns.every(
      (turn) =>
        typeof turn?.id === "string" &&
        typeof turn.question === "string" &&
        typeof turn.answer?.text === "string" &&
        Array.isArray(turn.answer.links) &&
        turn.answer.links.every(
          (link) => typeof link?.label === "string" && typeof link.route?.page === "string",
        ),
    )
  );
}
function read(key: string): { store: Store; raw: string | null | undefined } {
  const t = empty();
  const store = { current: t.id, threads: [t] };
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return { store, raw };
    const data: Store = JSON.parse(raw);
    if (Array.isArray(data?.threads) && data.threads.length && data.threads.every(validThread)) {
      if (!data.threads.some((x) => x.id === data.current)) data.current = data.threads[0]!.id;
      return { store: data, raw };
    }
  } catch {
    // A corrupted or inaccessible history must never be replaced with an empty one.
  }
  return { store, raw: undefined };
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
  const [initial] = useState(() => read(key));
  const lastSaved = useRef(initial.raw);
  const [store, set] = useState(initial.store);
  const [warning, warn] = useState("");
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
        if (draft || invoiceMode)
          sessionStorage.setItem(draftKey, JSON.stringify({ draft, invoiceMode }));
        else sessionStorage.removeItem(draftKey);
        warnDraft("");
      } catch {
        warnDraft("This tab cannot save your unsent draft. Copy it before leaving.");
      }
    },
    [draftKey],
  );
  useEffect(() => {
    if (lastSaved.current === undefined) {
      queueMicrotask(() => warn("Chat history could not be read. New messages are temporary."));
      return;
    }
    try {
      const raw = JSON.stringify(store);
      if (raw === lastSaved.current) return;
      if (localStorage.getItem(key) !== lastSaved.current) {
        queueMicrotask(() =>
          warn(
            "Another tab changed chat history. Copy unsaved messages and reload to continue saving.",
          ),
        );
        return;
      }
      localStorage.setItem(key, raw);
      lastSaved.current = raw;
      queueMicrotask(() => warn(""));
    } catch {
      queueMicrotask(() =>
        warn(
          "Browser storage is full. New chat messages are temporary. Delete older chats to make room.",
        ),
      );
    }
  }, [key, store]);
  function select(id: string) {
    set((prev) => (prev.threads.some((t) => t.id === id) ? { ...prev, current: id } : prev));
  }
  function create() {
    const existing = store.threads.find((t) => !t.turns.length && !getDraft(t.id));
    if (existing) {
      select(existing.id);
      return;
    }
    const thread = empty(current.choice);
    set((prev) => ({ current: thread.id, threads: [thread, ...prev.threads] }));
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
