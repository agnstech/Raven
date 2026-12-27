import { ageingReport } from "./ageing";
import { briefFollowUp, type Reply } from "./answers";
import { displayDate, money, type Books } from "./books";

export function dailyBrief(q: string, books: Books, day: string): Reply | undefined {
  const query = q
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[?!.]+$/, "")
    .replace(/\s+/g, " ");
  if (
    !/^(?:(?:show me |give me )?(?:my |the )?(?:daily brief(?:ing)?|today's brief(?:ing)?|today's follow-ups?)|what needs (?:my )?attention today|what(?: is|'s) due today|what should i follow up on today)$/.test(
      query,
    )
  )
    return undefined;

  const due = {
    parties: books.parties,
    invoices: books.invoices.filter((invoice) => invoice.dueDate && invoice.dueDate <= day),
  };
  const lines = [`Daily briefing · ${displayDate(day)}`];
  const links: Reply["links"] = [];
  for (const kind of ["sale", "purchase"] as const) {
    const { overdue, total, rows } = ageingReport(due, kind, day);
    const action = kind === "sale" ? "Collect" : "Pay";
    lines.push("", `${action}: ${money(overdue)} overdue, ${money(total - overdue)} due today.`);
    if (rows.length) {
      const parties = rows.slice(0, 3).map(({ party, total }) => `${party.name} ${money(total)}`);
      if (rows.length > 1 || rows[0]!.lines.length > 1) lines.push(parties.join(", "));
      const next = briefFollowUp(rows, day);
      if (next) {
        lines.push(next.text);
        links.push(...next.links);
      }
    }
  }
  return {
    text: lines.join("\n"),
    links: [
      ...links,
      { label: "Open invoices", route: { page: "sales", filter: "Open" } },
      { label: "Open bills", route: { page: "purchases", filter: "Open" } },
    ],
  };
}
