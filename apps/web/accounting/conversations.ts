import { useState, useEffect } from "react";
import type { Reply } from "./answers";
import { initialSelection, type Selection } from "./chat";
import { today, money, type Books, type Route } from "./books";
import { cashData, outstanding, sumOpen } from "./Overview";

export type Scope = "none" | "totals" | "open" | "document";
export const scopes = {
  none: "No records",
  totals: "Business totals",
  open: "Open documents",
  document: "Current document",
};
export interface Turn {
  id: string;
  question: string;
  answer: Reply;
  revision: number;
  via: string;
  provider: string;
  scope: Scope;
  error?: boolean;
  attachment?: string;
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
  return { id: crypto.randomUUID(), title: "New chat", turns: [], choice };
}
function read(key: string): Store {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "null");
    if (data?.threads?.some((x: Thread) => x.id === data.current)) return data;
  } catch {
    /* Start a clean conversation when the browser storage is unavailable. */
  }
  const t = empty();
  return { current: t.id, threads: [t] };
}
export function useConversations(company: string) {
  const key = "aara.chat.v2." + company;
  const [store, set] = useState(() => read(key));
  const [warning, warn] = useState("");
  const current = store.threads.find((t) => t.id === store.current)!;
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(store));
    } catch {
      queueMicrotask(() =>
        warn(
          "Browser storage is full. New chat messages are temporary. Delete older chats to make room.",
        ),
      );
    }
  }, [key, store]);
  function select(id: string) {
    set((prev) => ({ ...prev, current: id }));
  }
  function create() {
    const existing = store.threads.find((t) => !t.turns.length);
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
        title: target.turns.length ? target.title : turn.question.slice(0, 64),
        turns: [...target.turns, turn],
      };
      return { ...prev, threads: [updated, ...prev.threads.filter((t) => t !== target)] };
    });
  }
  function remove(id: string) {
    if (
      !window.confirm(
        "Delete this conversation from this browser? Your accounting records stay unchanged.",
      )
    )
      return;
    const threads = store.threads.filter((t) => t.id !== id);
    if (!threads.length) threads.push(empty());
    set({ threads, current: id === store.current ? threads[0]!.id : store.current });
    warn("");
  }
  return { current, threads: store.threads, change, append, select, create, remove, warning };
}
export type Conversations = ReturnType<typeof useConversations>;
export function contextFor(scope: Scope, books: Books, route: Route) {
  if (scope === "none") return "";
  const rows = books.invoices.filter((d) => d.status === "issued");
  if (scope === "document") {
    if (route.page !== "invoice") return "";
    const d = books.invoices.find((i) => i.id === route.id);
    if (!d) return "";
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
        paid: money(d.paid),
        outstanding: money(outstanding(d)),
      },
      null,
      2,
    );
  }
  const sales = rows.filter((i) => i.kind === "sale");
  const bills = rows.filter((i) => i.kind === "purchase");
  const cash = cashData(books);
  const open = rows
    .filter((i) => outstanding(i) > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return JSON.stringify(
    {
      asOf: today(),
      period: "All recorded activity",
      salesIncludingTax: money(sales.reduce((s, i) => s + i.total, 0)),
      purchasesIncludingTax: money(bills.reduce((s, i) => s + i.total, 0)),
      receivable: money(sumOpen(sales)),
      payable: money(sumOpen(bills)),
      receipts: money(cash.reduce((s, i) => s + (i.sale ? i.amount : 0), 0)),
      payments: money(cash.reduce((s, i) => s + (i.sale ? 0 : i.amount), 0)),
      overdueReceivable: money(sumOpen(sales.filter((i) => i.dueDate < today()))),
      overduePayable: money(sumOpen(bills.filter((i) => i.dueDate < today()))),
      openCount: open.length,
      ...(scope === "open"
        ? {
            earliest20: open.slice(0, 20).map((i) => ({
              number: i.number,
              contact: i.party.name,
              kind: i.kind,
              due: i.dueDate,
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
) {
  const previous = thread.turns
    .filter(
      (t) =>
        !t.error &&
        !t.attachment &&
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
