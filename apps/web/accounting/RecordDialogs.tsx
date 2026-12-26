import { useState } from "react";
import { ArrowUpRight, MessageSquare, Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { money, type Entry, type Snapshot } from "@t3tools/client-runtime/accounting-demo";
import { brand, Dialog, Merchant, Status } from "./Common";

export function RecordDetails({
  row,
  close,
  context,
  draft,
}: {
  row: Entry;
  close: () => void;
  context: () => void;
  draft: () => void;
}) {
  const unpaid = row.status === "Overdue";
  return (
    <Dialog title={row.id} close={close}>
      <div className="mb-3 flex items-center gap-2.5">
        <Merchant row={row} />
        <h2 className="flex-1 text-base font-semibold">{row.name}</h2>
        <Status row={row} />
      </div>
      <p className="mb-4 text-[30px] font-semibold tracking-tight">{money(row.amount)}</p>
      <dl className="mb-5 divide-y divide-border rounded-xl bg-quiet px-4">
        {[
          [unpaid ? "Due date" : "Payment date", row.day + " " + row.month + " 2026"],
          ["Category", row.category],
          ["Cash impact", unpaid ? "No payment yet" : row.amount > 0 ? "Money in" : "Money out"],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 py-3 text-[13px]">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button onClick={context} variant={unpaid ? "outline" : "default"}>
          <MessageSquare />
          Ask {brand}
        </Button>
        {unpaid && (
          <Button onClick={draft}>
            Draft reminder <ArrowUpRight />
          </Button>
        )}
      </div>
    </Dialog>
  );
}

export function Find({
  books,
  close,
  inspect,
}: {
  books: Snapshot;
  close: () => void;
  inspect: (row: Entry) => void;
}) {
  const [text, setText] = useState("");
  const query = text.toLowerCase().trim();
  const matches = books.entries.filter((row) =>
    [
      row.name,
      row.id,
      row.category,
      row.status,
      money(row.amount),
      String(Math.abs(row.amount)),
    ].some((s) => s.toLowerCase().includes(query)),
  );
  return (
    <Dialog title={"Search " + books.month} close={close}>
      <div className="flex items-center gap-2">
        <Search size={17} />
        <Input
          nativeInput
          type="search"
          aria-label="Search all records"
          placeholder="Name, amount or invoice number…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]) {
              e.preventDefault();
              inspect(matches[0]);
            }
          }}
        />
      </div>
      <div className="mt-4 max-h-[340px] overflow-y-auto">
        {matches.map((row) => (
          <button
            key={row.id}
            className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-quiet"
            onClick={() => inspect(row)}
          >
            <Merchant row={row} />
            <span className="flex-1">
              {row.name}
              <small className="block text-muted-foreground">
                {row.id} · {row.status}
              </small>
            </span>
            <b className="font-medium">{money(row.amount)}</b>
          </button>
        ))}
        {!matches.length && (
          <p className="py-4 text-center text-muted-foreground">
            No records found in {books.month}.
          </p>
        )}
      </div>
    </Dialog>
  );
}
