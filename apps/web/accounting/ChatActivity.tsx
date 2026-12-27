import { useEffect, useState } from "react";
import { Check, ChevronRight, CircleAlert, CircleStop, LoaderCircle } from "lucide-react";
import type { ChatAction } from "./chatActions";
import type { Reply } from "./answers";

export type Activity = {
  steps: string[];
  elapsed: number;
  outcome?: "failed" | "stopped";
};
export type Running = { started: number; steps: string[]; elapsed: number };

const saves: Record<ChatAction["command"]["type"], string> = {
  saveParty: "Add contact",
  saveStockItem: "Add inventory item",
  createAccount: "Create ledger account",
  saveOrder: "Save purchase order draft",
  saveQuotation: "Save quotation draft",
  saveInvoice: "Save invoice draft",
  confirmOrder: "Confirm purchase order",
  convertQuotation: "Convert quotation to invoice draft",
  convertOrder: "Convert order to bill draft",
  setQuotationStatus: "Update quotation status",
};
export function saveStep(action: ChatAction) {
  const c = action.command;
  return c.type === "saveInvoice" && c.invoice.kind === "purchase"
    ? "Save purchase bill draft"
    : saves[c.type];
}
export function localStep(reply: Reply) {
  if (reply.text.startsWith("Daily briefing")) return "Check due dates and outstanding balances";
  if (reply.text === "Open this page in Raven.") return "Find page in Raven";
  const target = reply.links[0]?.route;
  if (reply.reminder) return "Prepare payment reminder";
  switch (target?.page) {
    case "sales":
      return "Check customer balances";
    case "purchases":
      return "Check supplier balances";
    case "inventory":
      return "Check stock levels";
    case "gst":
      return "Review GST and ledger differences";
    case "home":
      return "Calculate cash movement";
    case "invoice":
      return target.payment ? "Prepare payment for review" : "Find invoice";
    case "vouchers":
      return "Prepare voucher for review";
    case "compose":
      return "Prepare draft for review";
    case "ageing":
      return "Check outstanding balances";
    case "quotations":
    case "orders":
      return "Check document request";
    default:
      return "Check request in Raven";
  }
}

export function startWork(step: string, previous?: Activity): Running {
  return {
    started: Date.now(),
    steps: [...(previous?.steps ?? []), step],
    elapsed: previous?.elapsed ?? 0,
  };
}
export function finishWork(work: Running, outcome?: Activity["outcome"]): Activity {
  return {
    steps: work.steps,
    elapsed: work.elapsed + Math.max(0, Date.now() - work.started),
    ...(outcome ? { outcome } : {}),
  };
}

function duration(ms: number) {
  const s = Math.floor(ms / 1000);
  if (s === 0) return "<1s";
  return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s";
}
function Timer({ work }: { work: Running }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return <span>Working for {duration(work.elapsed + Math.max(0, now - work.started))}</span>;
}

export function WorkingStatus({ step }: { step: string }) {
  const [work] = useState(() => startWork(step));
  return (
    <div className="aa-running">
      <LoaderCircle size={14} className="motion-safe:animate-spin" />
      <span role="status">{step}</span> · <Timer work={work} />
    </div>
  );
}

export function ChatActivity({ work }: { work: Activity | Running }) {
  const [expanded, toggle] = useState(false);
  const live = "started" in work;
  if (
    !Array.isArray(work?.steps) ||
    !work.steps.length ||
    !work.steps.every((s) => typeof s === "string") ||
    !Number.isFinite(work.elapsed)
  )
    return null;
  const status = live ? undefined : work.outcome;
  const Icon = live
    ? LoaderCircle
    : status === "failed"
      ? CircleAlert
      : status === "stopped"
        ? CircleStop
        : Check;
  const last = work.steps.at(-1);
  const instant = !live && !status && work.elapsed < 1000;
  const single = work.steps.length === 1;
  const timer = live ? (
    <Timer work={work} />
  ) : (
    <span>
      {status === "failed"
        ? "Failed after "
        : status === "stopped"
          ? "Stopped after "
          : "Worked for "}
      {duration(work.elapsed)}
    </span>
  );
  return (
    <div className="aa-activity" data-outcome={status}>
      {single && !instant ? (
        timer
      ) : (
        <button type="button" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
          {single ? (
            <>
              <Check size={14} />
              {last}
            </>
          ) : (
            timer
          )}
          <ChevronRight size={13} />
        </button>
      )}
      <div role={live ? "status" : undefined}>
        {instant && single
          ? expanded && <div className="aa-step">Completed in {duration(work.elapsed)}</div>
          : (expanded ? work.steps : [last]).map((step, index) => {
              const active = !expanded || index === work.steps.length - 1;
              const Mark = active ? Icon : Check;
              return (
                <div key={step} className="aa-step">
                  <Mark size={14} className={active && live ? "motion-safe:animate-spin" : ""} />
                  {step}
                </div>
              );
            })}
      </div>
    </div>
  );
}
