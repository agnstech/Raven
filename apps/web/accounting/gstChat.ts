import type { Reply } from "./answers";
import type { Books } from "./books";
import { formatPaise } from "./financialStatements";
import { checks, gstReport } from "./gst";
import { gstWorkpapers } from "./gstWorkpapers";

export function gstChatMonth(q: string, day: string): string | undefined {
  const request = q
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[?.!]$/, "");
  const match =
    /^(?:please )?(?:(?:check|review|show(?: me)?|give me|summarize|summarise|what's|what is) )?(?:(?:my|our|the|a) )?(?:(this|last|previous|current) month(?:'s)? )?gst(?: summary| check| report| overview)?(?: (?:for )?(this|last|previous|current) month)?$/.exec(
      request,
    );
  if (!match || (match[1] && match[2])) return;
  const period = match[1] ?? match[2];
  // Keep the supplied accounting day as a calendar date, independent of the host timezone.
  const month = day.slice(0, 7);
  if (period !== "last" && period !== "previous") return month;
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  return m === 1 ? String(year - 1) + "-12" : month.slice(0, 5) + String(m - 1).padStart(2, "0");
}

export function gstChatAnswer(q: string, books: Books, day: string): Reply | undefined {
  const month = gstChatMonth(q, day);
  if (!month) return;
  const report = gstReport(books, month);
  const { sale, purchase, rows, advances } = report;
  const papers = gstWorkpapers(report, books.company?.taxId ?? "");
  const counts = checks.flatMap((check) => {
    const count = rows.filter((row) => row.flags.some((flag) => flag.check === check)).length;
    return count ? [check + " " + count] : [];
  });
  const gaps = [papers.salesGap && "sales", papers.purchasesGap && "purchases"].filter(Boolean);
  const movements = advances.reduce((sum, group) => sum + group.rows.length, 0);
  return {
    text: [
      "GST check · Posting month " + month + " · Local books only",
      "Net sales " + formatPaise(sale.subtotal) + " · Output GST " + formatPaise(sale.tax),
      "Net purchases " +
        formatPaise(purchase.subtotal) +
        " · Input GST " +
        formatPaise(purchase.tax),
      "Documents " + rows.length + " · " + papers.held.length + " held for workpaper review",
      counts.length && "Documents flagged by check · " + counts.join(", "),
      gaps.length && "Ledger differences · " + gaps.join(" and "),
      movements && "Advance movements to review separately · " + movements,
      "Input GST does not establish ITC eligibility.",
    ]
      .filter(Boolean)
      .join("\n"),
    links: [
      { label: "GST review", route: { page: "gst", month } },
      { label: "GSTR-2B matching", route: { page: "gstrmatch", month } },
    ],
  };
}
