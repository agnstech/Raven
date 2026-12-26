import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  CornerDownRight,
  Paperclip,
  ReceiptText,
  X,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  money,
  overdue,
  signed,
  snapshot,
  topicView,
  total,
  transactions,
  type Entry,
  type Month,
  type Topic,
  type View,
} from "@t3tools/client-runtime/accounting-demo";
import { brand, IconButton, Merchant, Spark } from "./Common";

export interface Turn {
  id: number;
  question: string;
  month: Month;
  topic: Topic;
  entry?: Entry;
}
export interface Thread {
  id: number;
  title: string;
  turns: Turn[];
}
export const openingQuestion = "How’s my business doing this month?";
const suggestions = [
  openingQuestion,
  "Who still owes me money?",
  "What did I spend the most on?",
  "Compare November and December",
];
export const initialThreads: Thread[] = [
  {
    id: 1,
    title: "Monthly check-in",
    turns: [{ id: 1, question: openingQuestion, month: "December", topic: "summary" }],
  },
  {
    id: 2,
    title: "Unpaid invoices",
    turns: [{ id: 1, question: suggestions[1]!, month: "December", topic: "due" }],
  },
  {
    id: 3,
    title: "Top expenses",
    turns: [{ id: 1, question: suggestions[2]!, month: "December", topic: "spending" }],
  },
];
type Actions = {
  ask: (question: string, month: Month, entry?: Entry) => void;
  open: (view: View, month: Month) => void;
  inspect: (entry: Entry) => void;
};

function Answer({ turn, open, inspect, ask }: { turn: Turn } & Actions) {
  const { topic, month, entry } = turn;
  const books = snapshot(month);
  const { closing, received, net, spent, change, due, payments } = books;
  const target = topicView(topic);
  if (topic === "summary")
    return (
      <>
        <p>
          Your cash balance grew by <strong className="font-semibold text-gain">{change}</strong> in{" "}
          {month}. You now have <strong>{money(closing)}</strong> available.
        </p>
        <div className="my-4 rounded-[14px] border border-border px-4 pt-1 pb-3 text-[13px] shadow-[0_2px_4px_#16143205]">
          {[
            { label: "Money in", amount: received, fill: "bg-[#7160f6]" },
            { label: "Money out", amount: spent, fill: "bg-[#f5ab6c]" },
          ].map(({ label, amount, fill }) => (
            <button
              className="group block w-full pt-3 pb-1"
              key={label}
              onClick={() =>
                open(
                  { ...transactions, filter: label === "Money in" ? "Money in" : "Money out" },
                  month,
                )
              }
            >
              <span className="mb-1.5 flex items-center justify-between">
                <span className="font-medium text-muted-foreground group-hover:text-primary">
                  {label}
                </span>
                <span className="font-semibold tabular-nums">{money(amount)}</span>
              </span>
              <span className="block h-[7px] rounded-full bg-[#f0f1f6]">
                <span
                  className={"block h-full rounded-full " + fill}
                  style={{ width: (amount / Math.max(received, spent)) * 100 + "%" }}
                />
              </span>
            </button>
          ))}
          <button
            className="mt-3 flex w-full items-center justify-between border-t border-border pt-3 font-medium hover:text-primary"
            onClick={() => open(transactions, month)}
          >
            Net cash flow <strong className="text-gain">{signed(net)}</strong>
          </button>
        </div>
        <p>
          You also have{" "}
          <button
            className="rounded font-semibold text-primary hover:underline"
            onClick={() => open(overdue, month)}
          >
            {due.length} overdue invoices
          </button>{" "}
          worth <strong>{money(total(due))}</strong>. Want to follow up?
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => open(overdue, month)}>
            <ReceiptText />
            Review invoices
          </Button>
          <Button variant="outline" size="sm" onClick={() => ask("Draft reminders", month)}>
            Draft reminders
          </Button>
        </div>
      </>
    );
  if (topic === "draft")
    return (
      <div>
        <p>
          I’ve prepared{" "}
          {entry ? "a reminder for " + entry.name : due.length + " reminders for " + month}.{" "}
          {entry ? "Open the draft" : "Choose a customer"} to review the wording. Nothing has been
          sent.
        </p>
        {(entry ? [entry] : due).map((row) => (
          <button
            key={row.id}
            className="mt-2 flex w-full items-center gap-2.5 rounded-xl border border-border p-3 text-left hover:bg-quiet"
            onClick={() => open({ ...overdue, reminderId: row.id }, month)}
          >
            <Merchant row={row} />
            <span className="flex-1 text-[13px] font-medium">{row.name}</span>
            <b className="text-[13px]">{money(row.amount)}</b>
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
    );
  if (topic === "explain" && entry)
    return (
      <>
        <p>
          {entry.name} · {entry.id}
        </p>
        <p className="my-2">
          {entry.status === "Overdue"
            ? money(entry.amount) +
              " was due on " +
              entry.day +
              " " +
              entry.month +
              ". This amount isn’t counted in your cash balance."
            : "This " +
              entry.category.toLowerCase() +
              " payment " +
              (entry.amount < 0 ? "reduced" : "increased") +
              " your cash balance by " +
              money(entry.amount) +
              " on " +
              entry.day +
              " " +
              entry.month +
              "."}
        </p>
        <Button variant="outline" size="sm" onClick={() => inspect(entry)}>
          Open record <ArrowUpRight />
        </Button>
      </>
    );
  if (topic === "compare") {
    const nov = snapshot("November");
    const dec = snapshot("December");
    return (
      <>
        <p>
          Net cash flow was <strong>{signed(dec.net)}</strong> in December through the 26th,
          compared with <strong>{signed(nov.net)}</strong> in all of November.
        </p>
        <p className="mt-2 mb-3">
          December has {dec.balances.length} days of data. November has {nov.balances.length}.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => open({ page: "Overview", filter: "All" }, "December")}
        >
          Compare balances <ArrowRight />
        </Button>
      </>
    );
  }
  if (topic === "help" || !target)
    return (
      <>
        <p>
          This demo can show cash flow, spending, payments and overdue invoices. Try a question
          below.
        </p>
        <Suggestions ask={ask} month={month} />
      </>
    );
  const records =
    topic === "due"
      ? due
      : payments.filter((row) => (topic === "income" ? row.amount > 0 : row.amount < 0));
  return (
    <>
      <p>
        {topic === "due" ? "Customers owe you" : topic === "income" ? "You received" : "You spent"}{" "}
        <strong>{money(total(records))}</strong>{" "}
        {topic === "due" ? "as of " + books.asOf : "in " + month}.{" "}
        {topic === "due"
          ? "Here are the overdue invoices."
          : "Here are the three largest payments."}
      </p>
      <div className="my-3 divide-y divide-border">
        {records
          .toSorted((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
          .slice(0, 3)
          .map((row) => (
            <button
              className="flex w-full items-center gap-2 py-2 text-left text-[13px] hover:text-primary"
              key={row.id}
              onClick={() => inspect(row)}
            >
              <Merchant row={row} />
              <span className="flex-1">{row.name}</span>
              <b>{money(row.amount)}</b>
              <ArrowUpRight size={14} />
            </button>
          ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => open(target, month)}>
          View records <ArrowRight />
        </Button>
        {topic === "due" && (
          <Button size="sm" variant="secondary" onClick={() => ask("Draft reminders", month)}>
            Draft reminders
          </Button>
        )}
      </div>
    </>
  );
}

function Suggestions({ ask, month }: { ask: Actions["ask"]; month: Month }) {
  return (
    <div className="mt-5 grid gap-2">
      {suggestions.map((q) => (
        <button
          key={q}
          className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-3 text-left text-[13px] font-medium hover:bg-quiet"
          onClick={() => ask(q, month)}
        >
          {q}
          <ArrowUpRight size={15} />
        </button>
      ))}
    </div>
  );
}

export function Conversation({
  month,
  thread,
  context,
  clearContext,
  add,
  ...actions
}: {
  month: Month;
  thread: Thread;
  context: Entry | undefined;
  clearContext: () => void;
  add: (files: FileList) => void;
} & Actions) {
  const [text, setText] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { turns } = thread;
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || turns.length < 2) return;
    el.scrollTop =
      el.lastElementChild instanceof HTMLElement
        ? el.lastElementChild.offsetTop - 15
        : el.scrollHeight;
  }, [turns]);
  useLayoutEffect(() => {
    if (context) input.current?.focus();
  }, [context]);
  function send() {
    const question = text.trim() || (context ? "Explain this record" : "");
    if (!question) {
      input.current?.focus();
      return;
    }
    actions.ask(question, context?.month ?? month, context);
    setText("");
  }
  return (
    <div className="flex size-full flex-col">
      <div
        className="relative min-h-0 flex-1 overflow-y-auto px-5 pb-4 [overflow-wrap:anywhere] xl:px-6"
        ref={scroll}
        aria-live="polite"
      >
        {turns.length === 0 ? (
          <div className="pt-16">
            <Spark size={36} />
            <h2 className="mt-4 text-xl font-semibold tracking-tight">
              What would you like to check?
            </h2>
            <Suggestions ask={actions.ask} month={month} />
          </div>
        ) : (
          <div className="flex items-center justify-center gap-3 pt-6 pb-1 text-[11px] font-medium text-[#898e9f] before:h-px before:flex-1 before:bg-[#eff0f4] after:h-px after:flex-1 after:bg-[#eff0f4]">
            {snapshot(turns[0]!.month).asOf}
          </div>
        )}
        {turns.map((turn) => (
          <article
            className="pt-5 text-[14px] leading-[1.6] tracking-[-.012em] [&_strong]:font-semibold"
            key={turn.id}
          >
            <div className="ml-auto w-fit max-w-[94%] rounded-2xl rounded-br-[5px] bg-[#efedff] px-4 py-2.5 text-[#302b51]">
              {turn.entry && (
                <p className="mb-1 text-xs font-medium text-primary">
                  {turn.entry.name} · {turn.entry.id}
                </p>
              )}
              <p dir="auto" className="whitespace-pre-wrap">
                {turn.question}
              </p>
            </div>
            <div className="mt-6 mb-2.5 flex items-center gap-2">
              <Spark size={23} />
              <b className="font-semibold">{brand}</b>
            </div>
            <Answer turn={turn} {...actions} />
          </article>
        ))}
      </div>
      <div className="shrink-0 px-4 pt-2 pb-4 xl:px-5 xl:pb-5">
        {turns.length > 0 && !context && (
          <button
            className="mb-2 flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] text-muted-foreground hover:bg-quiet hover:text-primary"
            onClick={() =>
              actions.ask(
                turns.at(-1)?.topic === "compare"
                  ? openingQuestion
                  : "Compare November and December",
                month,
              )
            }
          >
            <CornerDownRight size={13} />
            {turns.at(-1)?.topic === "compare" ? "Show my overview" : "Compare months"}
          </button>
        )}
        <div className="rounded-[18px] border border-[#d8d9e4] bg-white p-3 shadow-[0_3px_12px_#2523500b,0_1px_2px_#25235008] focus-within:border-primary/60 focus-within:ring-3 focus-within:ring-primary/8">
          {context && (
            <div className="mb-2 flex items-center justify-between rounded-md bg-secondary px-2 text-xs text-primary">
              {context.name} · {context.id}
              <IconButton label="Remove context" icon={X} small onClick={clearContext} />
            </div>
          )}
          <textarea
            ref={input}
            rows={2}
            aria-label={"Ask " + brand}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="block max-h-32 w-full resize-none border-none px-1 pt-0.5 text-[14px] leading-5 outline-none placeholder:text-placeholder focus:outline-none"
            placeholder={context ? "Explain this record" : "Ask " + brand + " about your business…"}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div className="mt-2 flex items-center gap-2">
            <IconButton
              icon={Paperclip}
              label="Attach files"
              onClick={() => picker.current?.click()}
            />
            <input
              type="file"
              accept="application/pdf,image/*,.csv"
              hidden
              ref={picker}
              multiple
              onChange={(e) => {
                if (e.target.files?.length) add(e.target.files);
                e.target.value = "";
              }}
            />
            <span className="flex-1 text-xs text-muted-foreground">Demo chat</span>
            <button
              className="grid size-8 place-items-center rounded-[11px] bg-primary text-white shadow-sm hover:bg-[#4331dd]"
              aria-label="Send message"
              aria-keyshortcuts="Enter"
              onClick={send}
            >
              <ArrowUp size={19} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
