import type { Reply } from "./answers";
import { displayDate, type Books, type Invoice } from "./books";
import { financialStatement, formatPaise, outstanding, trialBalance } from "./financialStatements";

function offset(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
}

// All amounts are bigint paise. Today is the first of 30 calendar days.
export function cashProjection(books: Books, day: string) {
  const end = offset(day, 29);
  const balances = trialBalance(books.postings, { from: "", to: day }, true);
  const opening = (balances.get("Cash")?.closing ?? 0n) + (balances.get("Bank")?.closing ?? 0n);
  let receipts = 0n,
    payments = 0n,
    overdueReceipts = 0n,
    overduePayments = 0n;
  const sources: Invoice[] = [];
  for (const invoice of books.invoices) {
    if (
      invoice.status !== "issued" ||
      invoice.date > day ||
      !invoice.dueDate ||
      invoice.dueDate > end
    )
      continue;
    const amount = BigInt(outstanding(invoice));
    if (!amount) continue;
    const sale = invoice.kind === "sale";
    if (invoice.dueDate < day) {
      if (sale) overdueReceipts += amount;
      else overduePayments += amount;
      continue;
    }
    if (sale) receipts += amount;
    else payments += amount;
    sources.push(invoice);
  }
  const net = receipts - payments;
  return {
    start: day,
    end,
    opening,
    receipts,
    payments,
    net,
    closing: opening + net,
    overdueReceipts,
    overduePayments,
    sources,
  };
}

function invoiceLinks(rows: Invoice[]): Reply["links"] {
  return rows.map(({ number, id }) => ({ label: number, route: { page: "invoice", id } }));
}

function forecast(books: Books, day: string): Reply {
  const p = cashProjection(books, day);
  const rows = p.sources.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5);
  return {
    text: [
      "30-day cash projection · " + displayDate(day) + " to " + displayDate(p.end),
      "Cash and bank today " + formatPaise(p.opening),
      "Expected receipts " + formatPaise(p.receipts) + " · Payments " + formatPaise(p.payments),
      "Net movement " + formatPaise(p.net) + " · Projected balance " + formatPaise(p.closing),
      "Assumes full settlement on due dates for issued open documents only. No new business or unscheduled costs.",
      "Overdue amounts excluded · Receivable " +
        formatPaise(p.overdueReceipts) +
        " · Payable " +
        formatPaise(p.overduePayments),
      rows.length
        ? "Earliest due (" + rows.length + " of " + p.sources.length + ")"
        : "No open documents due in this period.",
      ...rows.map(
        (i) =>
          displayDate(i.dueDate) +
          " · " +
          i.number +
          " · " +
          (i.kind === "sale" ? "Collect " : "Pay ") +
          formatPaise(outstanding(i)),
      ),
    ].join("\n"),
    links: [
      ...invoiceLinks(rows),
      { label: "Outstanding balances", route: { page: "ageing" } },
      { label: "Ledger", route: { page: "ledger" } },
    ],
  };
}

function profit(books: Books, day: string): Reply {
  const start = day.slice(0, 7) + "-01";
  const last = offset(start, -1);
  const previous = last.slice(0, 7) + "-01";
  function period(from: string, to: string) {
    const result = financialStatement(books.postings, { from, to }, "Profit & loss");
    return {
      profit: result.summary?.movement ?? 0n,
      rows: new Map(result.rows.filter((row) => !row[2]).map(([label, value]) => [label, value])),
    };
  }
  const now = period(start, day);
  const before = period(previous, last);
  const drivers = ["Sales excluding tax", "Other income", "Purchases excluding tax", "Expenses"]
    .map((label, index) => {
      const change = (now.rows.get(label) ?? 0n) - (before.rows.get(label) ?? 0n);
      const impact = index < 2 ? change : -change;
      return { label, change, impact, size: impact < 0n ? -impact : impact };
    })
    .filter((d) => d.size)
    .sort((a, b) => (a.size > b.size ? -1 : a.size < b.size ? 1 : 0));
  const accounts = new Set<string>();
  for (const line of books.postings) {
    if (
      line.date >= previous &&
      line.date <= day &&
      drivers.some(
        (d) => d.label.replace(" excluding tax", "") === (line.accountGroup ?? line.account),
      )
    )
      accounts.add(line.account);
  }
  return {
    text: [
      "Profit · Month to date vs full previous month",
      displayDate(start) + " to " + displayDate(day) + " · " + formatPaise(now.profit),
      displayDate(previous) + " to " + displayDate(last) + " · " + formatPaise(before.profit),
      "Change " + formatPaise(now.profit - before.profit),
      drivers.length ? "Drivers by impact on profit" : "No change in income or cost groups.",
      ...drivers.map(
        (d) =>
          d.label +
          " changed by " +
          formatPaise(d.change) +
          " · Profit impact " +
          formatPaise(d.impact),
      ),
      "Based on posted income less purchases and expenses, excluding GST. The current month may be incomplete.",
    ].join("\n"),
    links: [
      { label: "Financial statements", route: { page: "reports" } },
      ...Array.from(accounts)
        .slice(0, 5)
        .map((account) => ({ label: account, route: { page: "ledger" as const, account } })),
    ],
  };
}

function review(books: Books, day: string, anomalies: boolean, days = 0): Reply {
  const cutoff = offset(day, -days);
  const seen = new Map<string, Invoice>();
  const flagged = new Set<Invoice>();
  for (const i of books.invoices) {
    if (i.status !== "issued" || i.date > day) continue;
    if (!anomalies) {
      if (i.kind === "sale" && i.dueDate && i.dueDate <= cutoff && outstanding(i) > 0)
        flagged.add(i);
      continue;
    }
    const key = JSON.stringify([i.partyId, i.kind, i.date, i.total]);
    const first = seen.get(key);
    if (first) {
      flagged.add(first);
      flagged.add(i);
    } else seen.set(key, i);
  }
  const rows = Array.from(flagged)
    .sort((a, b) => (anomalies ? a.date.localeCompare(b.date) : outstanding(b) - outstanding(a)))
    .slice(0, 6);
  return {
    text: [
      anomalies
        ? "Possible duplicates · Issued documents with the same party, type, date and total. Check before taking action."
        : days
          ? "Collection follow-ups · At least " + days + " days overdue. Nothing sent."
          : "Collection follow-ups · Open customer invoices due today or overdue, largest balance first. Nothing sent.",
      "As of " + displayDate(day) + " · Showing " + rows.length + " of " + flagged.size,
      ...rows.map(
        (i) =>
          i.party.name +
          " · " +
          i.number +
          " · " +
          (anomalies ? displayDate(i.date) : "Due " + displayDate(i.dueDate)) +
          " · " +
          formatPaise(anomalies ? i.total : outstanding(i)),
      ),
    ].join("\n"),
    links: [
      ...invoiceLinks(rows),
      ...(anomalies
        ? [
            { label: "Sales", route: { page: "sales" as const } },
            { label: "Purchases", route: { page: "purchases" as const } },
          ]
        : [{ label: "Outstanding balances", route: { page: "ageing" as const } }]),
    ],
  };
}

export function localReport(question: string, books: Books, day: string): Reply | undefined {
  const q = question.toLowerCase().replace(/[-‐‑]/g, " ");
  if (
    /\bcash(?:flow)?\b/.test(q) &&
    /\b(project\w*|forecast\w*|next month|30 days?|thirty days?|predict\w*)\b/.test(q)
  )
    return forecast(books, day);
  if (
    /\bprofits?\b/.test(q) &&
    /\b(compare\w*|vs|versus|month\w*|why|drivers?|chang\w*|drop\w*|fell|rise|down|up)\b/.test(q)
  )
    return profit(books, day);
  const overdue = /\b(\d{1,4})\s*days?\b/.exec(q);
  if (
    overdue &&
    /\b(overdue|unpaid|haven.t paid|collections?|follow up|payment reminders?)\b/.test(q)
  ) {
    return review(
      books,
      day,
      false,
      Number(overdue[1]) + (/\b(over|more than)\s+\d/.test(q) ? 1 : 0),
    );
  }
  if (/\b(anomal\w*|unusual|duplicates?|suspicious)\b/.test(q)) return review(books, day, true);
  if (/\b(collections?|follow ups?|follow up with|chase)\b/.test(q))
    return review(books, day, false);
}
