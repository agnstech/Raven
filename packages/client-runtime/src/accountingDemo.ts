export const months = ["November", "December"] as const;
export type Month = (typeof months)[number];
export type Page = "Overview" | "Transactions" | "Invoices" | "Files";
export type Filter = "All" | "Money in" | "Money out" | "Overdue";
export interface Entry {
  id: string;
  name: string;
  category: string;
  amount: number;
  day: number;
  month: Month;
  status: "Received" | "Paid" | "Overdue";
}
export interface View {
  page: Page;
  filter: Filter;
  day?: number;
  reminderId?: string;
}

export const overview: View = { page: "Overview", filter: "All" };
export const transactions: View = { page: "Transactions", filter: "All" };
export const overdue: View = { page: "Invoices", filter: "Overdue" };
export const money = (n: number) => "₹" + Math.abs(n).toLocaleString("en-IN");
export const signed = (n: number) => (n < 0 ? "−" : "+") + money(n);
export const total = (rows: readonly Entry[]) => rows.reduce((sum, row) => sum + row.amount, 0);
const customers = ["Arc Studio", "Layers", "Orbit Labs", "Sage & Co.", "Brightside", "Pixel Works"];
const suppliers = [
  ["Studio Spaces", "Office rent"],
  ["Linear", "Software"],
  ["Paper & Ink", "Supplies"],
  ["Cloud Nine", "Hosting"],
  ["Parcel Express", "Delivery"],
  ["Luma Print", "Printing"],
  ["Design Depot", "Supplies"],
] as const;

const dailyCash = {
  December: [
    18000, -9800, 32500, 42500, -14000, 15200, -30000, -16900, 29500, 56000, 13800, -21000, 35700,
    -14800, 9800, 42200, 17400, -22500, -18100, 64000, 17800, -11600, 8600, 38000, -24500, 46500,
  ],
  November: [
    18000, 10000, -24000, 35000, 24000, -19500, -22000, 6000, 32000, -8000, 19000, 8000, -18000,
    23000, -8200, 4000, 20000, -16700, 24000, 11000, -4000, 21500, -21000, -8500, 9800, 28000,
    -16000, 15200, 14600, -10700,
  ],
};
const openInvoices = {
  December: [
    [5, "Forma Design", 42000],
    [12, "Oak & Willow", 28500],
    [21, "Prism Labs", 16000],
  ],
  November: [
    [9, "Copper House", 12000],
    [18, "Elm Studio", 25000],
  ],
} as const;

function records(month: Month): Entry[] {
  const prefix = month === "December" ? "12" : "11";
  const settled = dailyCash[month].map((amount, index): Entry => {
    const [name, category] =
      amount > 0
        ? [customers[index % customers.length]!, "Sales"]
        : suppliers[index % suppliers.length]!;
    return {
      name,
      category,
      amount,
      month,
      day: index + 1,
      id: (amount > 0 ? "INV" : "PAY") + "-" + prefix + String(index + 1).padStart(2, "0"),
      status: amount > 0 ? "Received" : "Paid",
    };
  });
  const unpaid = openInvoices[month].map(([day, name, amount], i): Entry => ({
    id: "INV-" + prefix + (80 + i),
    day,
    month,
    name,
    category: "Sales",
    amount,
    status: "Overdue",
  }));
  return [...settled, ...unpaid].sort((a, b) => b.day - a.day);
}

export function snapshot(month: Month) {
  const entries = records(month);
  const payments = entries.filter((row) => row.status !== "Overdue");
  const due = entries.filter((row) => row.status === "Overdue");
  const received = total(payments.filter((row) => row.amount > 0));
  const spent = -total(payments.filter((row) => row.amount < 0));
  const net = received - spent;
  const opening = month === "December" ? 944300 : 944300 - net;
  let running = opening;
  const balances = dailyCash[month].map((value) => (running += value));
  return {
    month,
    entries,
    payments,
    due,
    received,
    spent,
    net,
    opening,
    balances,
    closing: opening + net,
    change: ((100 * net) / opening).toFixed(1) + "%",
    asOf: balances.length + " " + month + " 2026",
  };
}
export type Snapshot = ReturnType<typeof snapshot>;

export function visibleEntries(books: Snapshot, view: View, search = "") {
  const source =
    view.page === "Invoices" ? books.entries.filter((row) => row.amount > 0) : books.payments;
  const query = search.trim().toLowerCase();
  return source.filter((row) => {
    if (view.filter === "Money in" && row.amount <= 0) return false;
    if (view.filter === "Money out" && row.amount >= 0) return false;
    if (view.filter === "Overdue" && row.status !== "Overdue") return false;
    if (view.day !== undefined && row.day !== view.day) return false;
    return [
      row.id,
      row.name,
      row.category,
      row.status,
      String(Math.abs(row.amount)),
      money(row.amount),
    ].some((field) => field.toLowerCase().includes(query));
  });
}

export function reminder(row: Entry) {
  return (
    "Hi " +
    row.name +
    ",\n\nJust a quick reminder that " +
    row.id +
    " for " +
    money(row.amount) +
    " was due on " +
    row.day +
    " " +
    row.month +
    " 2026. Could you let us know when to expect payment? If you’ve already paid, thank you and please disregard this note.\n\nNorthstar Studio"
  );
}

export function exportRows(rows: Entry[]) {
  return [
    "Reference,Name,Date,Date type,Category,Status,Amount (INR)",
    ...rows.map((row) =>
      [
        row.id,
        row.name,
        row.day + " " + row.month + " 2026",
        row.status === "Overdue" ? "Due" : "Settled",
        row.category,
        row.status,
        row.amount,
      ].join(","),
    ),
  ].join("\r\n");
}

export type Topic =
  | "summary"
  | "due"
  | "draft"
  | "spending"
  | "income"
  | "explain"
  | "compare"
  | "help";
export function resolveTopic(text: string, context?: Entry): Topic {
  const query = text.toLowerCase();
  if (/remind|follow[ -]?up/.test(query) && (!context || context.status === "Overdue"))
    return "draft";
  if (context) return "explain";
  if (/draft|create|make an invoice|send|delete/.test(query)) return "help";
  if (/owe|due|unpaid|outstanding|collect|\blate\b/.test(query)) return "due";
  if (/compar|last month|previous|vs\b/.test(query)) return "compare";
  if (/paid (me|us)|got paid|customer payments/.test(query)) return "income";
  if (/spend|spent|expense|money out|cost|paid|supplier/.test(query)) return "spending";
  if (/invoice/.test(query)) return "due";
  if (/income|brought in|money in|sale|receiv|revenue/.test(query)) return "income";
  if (
    /cash|overview|balance|business|how.*doing|summary|summari|transaction|month|financial/.test(
      query,
    )
  )
    return "summary";
  return "help";
}

export function topicView(topic: Topic, entry?: Entry): View | undefined {
  switch (topic) {
    case "due":
      return overdue;
    case "draft":
      return { ...overdue, reminderId: entry?.id ?? "first" };
    case "summary":
    case "compare":
      return overview;
    case "income":
      return { ...transactions, filter: "Money in" };
    case "spending":
      return { ...transactions, filter: "Money out" };
    default:
      return undefined;
  }
}
