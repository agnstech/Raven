import type { Books } from "./books";
import { outstanding } from "./financialStatements";
import type { cashProjection } from "./localReports";

export type Projection = ReturnType<typeof cashProjection>;

// The first forecast point is today's remaining settlements, after today's posted balance.
export function cashTimeline(postings: Books["postings"], forecast: Projection) {
  const date = (n: number) =>
    new Date(Date.parse(forecast.start) + n * 86400000).toISOString().slice(0, 10);
  const changes = new Map<string, bigint>();
  const start = date(-29);
  for (const line of postings) {
    if (line.date < start || line.date > forecast.start) continue;
    const group = line.accountGroup ?? line.account;
    if (group === "Cash" || group === "Bank")
      changes.set(
        line.date,
        (changes.get(line.date) ?? 0n) + BigInt(line.debit) - BigInt(line.credit),
      );
  }
  let balance = forecast.opening;
  const posted = Array.from({ length: 30 }, (_, i) => {
    const day = date(-i);
    const point = { day, balance };
    balance -= changes.get(day) ?? 0n;
    return point;
  }).reverse();
  const due = new Map<string, bigint>();
  for (const d of forecast.sources) {
    const amount = BigInt(outstanding(d));
    due.set(d.dueDate, (due.get(d.dueDate) ?? 0n) + (d.kind === "sale" ? amount : -amount));
  }
  balance = forecast.opening;
  const projected = Array.from({ length: 30 }, (_, i) => {
    const day = date(i);
    balance += due.get(day) ?? 0n;
    return { day, balance };
  });
  return { posted, projected };
}
