import { browserModel, parseInvoice, suggestInvoice } from "./draft";
import { useEffect, useState, useRef, useLayoutEffect } from "react";
import { ArrowUp, ArrowUpRight, MessageSquarePlus, Sparkles, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { displayDate, money, type ScreenProps, type Route, type Books } from "./books";
import { outstanding, sumOpen, cashData } from "./Overview";
import { Copy, status } from "./Common";

const questions = [
  "Who owes me money?",
  "What do I need to pay?",
  "Show overdue invoices",
  "How much cash came in?",
  "Draft a payment reminder",
];
interface Reply {
  text: string;
  links: { label: string; route: Route }[];
  reminder?: string;
}
function response(question: string, books: Books, route: Route): Reply {
  const q = question.trim().toLowerCase();
  const docs = books.invoices;
  const contact = books.parties
    .filter((x) => q.includes(x.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0];
  const selected = route.page === "invoice" ? docs.find((d) => d.id === route.id) : undefined;
  const link = (label: string, route: Route) => ({ label, route });
  const one = (text: string, label: string, route: Route) => ({
    text,
    links: [link(label, route)],
  });
  if (/(create|new|add|make|raise|record).*(invoice|bill|purchase)/.test(q)) {
    const purchase = /bill|purchase/.test(q);
    return one(
      "Check the details in the editor before posting to your books.",
      purchase ? "Add purchase bill" : "Create sales invoice",
      {
        page: "compose",
        kind: purchase ? "purchase" : "sale",
        ...(contact ? { partyId: contact.id } : {}),
      },
    );
  }
  if (/cash|money in|receipts|collected|cash flow/.test(q)) {
    const payments = cashData(books);
    const income = payments.reduce((s, d) => s + (d.sale ? d.amount : 0), 0);
    const spent = payments.reduce((s, d) => s + (d.sale ? 0 : d.amount), 0);
    return one(
      "Across all recorded payments, customers paid " +
        money(income) +
        " and suppliers received " +
        money(spent) +
        ". Net movement is " +
        money(income - spent) +
        ".",
      "View payments",
      { page: "payments" },
    );
  }
  if (/remind|follow up|follow-up/.test(q)) {
    const candidates = docs.filter(
      (d) => outstanding(d) > 0 && d.kind === "sale" && (!contact || contact.id === d.partyId),
    );
    const invoice = selected ?? (candidates.length === 1 ? candidates[0] : undefined);
    if (!invoice || !candidates.includes(invoice))
      return {
        text: candidates.length
          ? "Open an outstanding sales invoice, then ask for a reminder."
          : "No outstanding sales invoices found.",
        links: candidates
          .slice(0, 8)
          .map((d) => link(d.number + " · " + d.party.name, { page: "invoice", id: d.id })),
      };
    return {
      text: "Here’s a draft. Review it before copying.",
      links: [link(invoice.number, { page: "invoice", id: invoice.id })],
      reminder:
        "Hello " +
        invoice.party.name +
        ",\n\nThis is a reminder about " +
        invoice.number +
        " for " +
        money(outstanding(invoice)) +
        " outstanding, due " +
        displayDate(invoice.dueDate) +
        ". Could you confirm when we can expect payment? If you’ve already paid, please ignore this note.\n\n" +
        invoice.company.name,
    };
  }
  if (/owe|due|pay|collect|outstanding|unpaid|supplier|late|pending/.test(q)) {
    const buying = /supplier|owe them|i owe|we owe|to pay|bills|payable/.test(q);
    const rows = docs
      .filter(
        (d) =>
          outstanding(d) > 0 &&
          d.kind === (buying ? "purchase" : "sale") &&
          (!contact || contact.id === d.partyId) &&
          (!/overdue|late/.test(q) || status(d) === "Overdue"),
      )
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return {
      text:
        money(sumOpen(rows)) +
        (buying ? " to pay" : " to collect") +
        " across " +
        rows.length +
        (/overdue|late/.test(q) ? " overdue " : " open ") +
        (buying ? "bill" : "invoice") +
        (rows.length === 1 ? "" : "s") +
        (contact ? " for " + contact.name : "") +
        ".",
      links: [
        ...rows
          .slice(0, 6)
          .map((d) =>
            link(d.party.name + " · " + money(outstanding(d)), { page: "invoice", id: d.id }),
          ),
        link(buying ? "View bills" : "View invoices", {
          page: buying ? "purchases" : "sales",
          filter: /overdue|late/.test(q) ? "Overdue" : "Open",
        }),
      ],
    };
  }
  if (contact)
    return one(
      "Review the transactions and running balance for " + contact.name + ".",
      "Open statement",
      { page: "party", id: contact.id },
    );
  if (selected)
    return one(
      selected.number +
        " · " +
        selected.party.name +
        " · " +
        status(selected) +
        ". Total " +
        money(selected.total) +
        ", paid " +
        money(selected.paid) +
        ", outstanding " +
        money(outstanding(selected)) +
        ".",
      "Open contact",
      { page: "party", id: selected.partyId },
    );
  return {
    text: "Quick answers cover payments, balances and reminders. For more complex questions, connect your AI client using the company’s MCP settings.",
    links: [link("Company settings", { page: "settings" })],
  };
}
export function Assistant({
  p,
  close,
  follow,
}: {
  p: ScreenProps;
  close: () => void;
  follow: (r: Route) => void;
}) {
  const [text, set] = useState("");
  const [model, setModel] = useState<Awaited<ReturnType<typeof browserModel>>>();
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState("");
  const [installing, setInstalling] = useState(false);
  async function install() {
    if (
      !model ||
      installing ||
      !window.confirm(
        "Your browser may download several GB for on-device invoice drafting. Continue?",
      )
    )
      return;
    setInstalling(true);
    setProgress("Preparing model…");
    try {
      const session = await model.model.create({
        signal: AbortSignal.timeout(900000),
        monitor(events) {
          events.addEventListener("downloadprogress", (event) =>
            setProgress("Downloading " + Math.round((event as ProgressEvent).loaded * 100) + "%"),
          );
        },
      });
      session.destroy();
      setModel({ ...model, ready: true });
      setProgress("");
    } catch {
      setProgress("Download unavailable. You can still use local commands.");
    } finally {
      setInstalling(false);
    }
  }
  useEffect(() => {
    void browserModel().then(setModel);
  }, []);
  const [turns, update] = useState<
    { id: string; question: string; answer: Reply; revision: number }[]
  >([]);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (turns.length && panel.current) panel.current.scrollTop = panel.current.scrollHeight;
  }, [turns]);
  function append(q: string, answer: Reply) {
    update([
      ...turns,
      {
        id: String(turns.length + 1),
        question: q,
        answer,
        revision: p.books.revision,
      },
    ]);
    set("");
  }
  function showDraft(q: string, draft: Awaited<ReturnType<typeof suggestInvoice>>, ai = false) {
    const { customer, item, total } = draft;
    const matches = p.books.parties.filter(
      (x) => x.role !== "supplier" && x.name.toLowerCase() === customer.toLowerCase(),
    );
    const partyId = matches.length === 1 ? matches[0]?.id : undefined;
    append(q, {
      text:
        (ai ? "On-device AI suggestion" : "Invoice suggestion") +
        " for " +
        customer +
        " · " +
        item.quantity +
        " × " +
        item.description +
        " at " +
        money(item.rate) +
        " with " +
        item.taxBps / 100 +
        "% GST. Total " +
        money(total) +
        ". " +
        (partyId ? "" : "Select or add the customer in the editor. ") +
        "Nothing has been saved.",
      links: [
        {
          label: "Review in invoice editor",
          route: {
            page: "compose",
            kind: "sale",
            suggestion: { customer, item },
            ...(partyId ? { partyId } : {}),
          },
        },
      ],
    });
  }
  function ask(q: string) {
    if (!q.trim() || working) return;
    try {
      const draft = parseInvoice(q);
      if (draft) return showDraft(q, draft);
      append(q, response(q, p.books, p.route));
    } catch {
      append(q, {
        text: "Check the quantity, rate and GST. Use a whole quantity and a positive rate.",
        links: [],
      });
    }
  }
  async function extract() {
    if (!model?.ready || working || !text.trim()) return;
    setWorking(true);
    try {
      showDraft(text, await suggestInvoice(model.model, text), true);
    } catch {
      append(text, {
        text: "Could not extract a single invoice line. Try the format “Invoice Acme for 2 x Design at 1000 + 18% GST”.",
        links: [],
      });
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-15 shrink-0 items-center gap-2 border-b border-border px-4">
        <Sparkles size={17} className="text-primary" />
        <strong className="flex-1">Ask Aara</strong>
        <Button
          variant="ghost-muted"
          size="icon"
          aria-label="Clear conversation"
          disabled={working}
          onClick={() => update([])}
        >
          <MessageSquarePlus />
        </Button>
        <Button variant="ghost-muted" size="icon" aria-label="Close assistant" onClick={close}>
          <X />
        </Button>
      </div>
      <div
        ref={panel}
        aria-live="polite"
        className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 text-sm leading-6 [overflow-wrap:anywhere]"
      >
        {!turns.length ? (
          <>
            <h2 className="mt-3 text-xl font-semibold tracking-tight">
              What do you want to check?
            </h2>
            <p className="text-[13px] leading-5 text-muted-foreground">
              Local quick answers for {p.books.company.name}. Choose a question or look up a contact
              by name.
            </p>
            <p className="text-[13px] leading-5 text-muted-foreground">
              Start a draft by typing “Invoice Acme for 2 x Design at 1000 + 18% GST”.
            </p>
            <div className="space-y-2">
              {questions.map((q) => (
                <button
                  key={q}
                  onClick={() => ask(q)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-border px-3 py-2.5 text-left text-[13px] font-medium hover:bg-quiet"
                >
                  {q}
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
          </>
        ) : (
          turns.map((t) => (
            <article key={t.id}>
              <div className="mb-4 ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-secondary px-4 py-2">
                {t.question}
              </div>
              <p>{t.answer.text}</p>
              {t.revision !== p.books.revision ? (
                <button className="mt-1 text-xs text-primary" onClick={() => ask(t.question)}>
                  Books changed · Ask again
                </button>
              ) : (
                <>
                  {t.answer.reminder && (
                    <div className="my-2 rounded-lg bg-quiet p-3 text-[13px] leading-5 whitespace-pre-line">
                      <p className="mb-2">{t.answer.reminder}</p>
                      <Copy value={t.answer.reminder} />
                    </div>
                  )}
                  {t.answer.links.map((l) => (
                    <button
                      className="mt-2 flex w-full items-center justify-between rounded-lg border border-border p-2 text-left text-[13px] text-primary hover:bg-quiet"
                      key={JSON.stringify(l.route)}
                      onClick={() => follow(l.route)}
                    >
                      {l.label}
                      <ArrowUpRight size={15} />
                    </button>
                  ))}
                </>
              )}
            </article>
          ))
        )}
      </div>
      <form
        className="m-4 mt-2 rounded-2xl border border-input p-3 shadow-panel focus-within:border-primary"
        onSubmit={(e) => {
          e.preventDefault();
          ask(text);
        }}
      >
        <textarea
          aria-label="Ask about your books"
          placeholder="Ask about your books…"
          className="w-full resize-none focus:outline-none"
          disabled={working}
          maxLength={500}
          value={text}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              ask(text);
            }
          }}
        />
        {progress && (
          <p className="text-xs my-2" role="status">
            {progress}
          </p>
        )}
        {model && !model.ready && (
          <button
            type="button"
            disabled={installing}
            className="text-xs text-primary my-2"
            onClick={() => void install()}
          >
            Download optional on-device AI
          </button>
        )}
        {model?.ready && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="my-2"
            disabled={!text.trim() || working}
            onClick={() => void extract()}
          >
            {working ? "Reading on device…" : "Draft invoice with on-device AI"}
          </Button>
        )}
        <div className="mt-1 flex items-center gap-2">
          <span className="flex-1 truncate text-xs text-muted-foreground">
            Local · {p.books.company.name}
          </span>
          <Button
            type="submit"
            size="icon"
            disabled={working || !text.trim()}
            aria-label="Ask question"
          >
            <ArrowUp />
          </Button>
        </div>
      </form>
    </div>
  );
}
