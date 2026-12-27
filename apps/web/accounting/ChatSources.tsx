import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Input } from "~/components/ui/input";
import { Button } from "~/components/ui/button";
import { money, today, type Books, type Route } from "./books";
import { PagedRegister } from "./PagedRegister";
import { Modal } from "./Common";
import { quotationStatus } from "./quotations";

export function ChatSources({
  books,
  close,
  select,
  open,
}: {
  books: Books;
  close: () => void;
  select: (question: string) => void;
  open: (route: Route) => void;
}) {
  const [orders, showOrders] = useState(false);
  const [search, filter] = useState("");
  const query = search.trim().toLowerCase();
  const date = today();
  const matches = useMemo(() => {
    const source = orders ? books.orders : books.quotations;
    const eligible = new Set(
      books.parties
        .filter(
          (party) => party.role === "both" || party.role === (orders ? "supplier" : "customer"),
        )
        .map((party) => party.id),
    );
    return source.filter(
      (row) =>
        eligible.has(row.partyId) &&
        !row.invoiceId &&
        row.date <= date &&
        ("validUntil" in row
          ? quotationStatus(row, date) === "accepted"
          : row.status === "confirmed") &&
        (!query ||
          row.number.toLowerCase().includes(query) ||
          row.party.name.toLowerCase().includes(query)),
    );
  }, [books.orders, books.quotations, books.parties, orders, date, query]);
  return (
    <Modal title="Create a draft from…" close={close}>
      <div className="mb-4 flex flex-wrap gap-2">
        {[false, true].map((buy) => (
          <Button
            key={String(buy)}
            size="sm"
            variant={orders === buy ? "default" : "outline"}
            aria-pressed={orders === buy}
            onClick={() => {
              showOrders(buy);
              filter("");
            }}
          >
            {buy ? "Purchase orders" : "Quotations"}
          </Button>
        ))}
      </div>
      <Input
        aria-label="Search by number or contact"
        value={search}
        onChange={(e) => filter(e.target.value)}
        placeholder="Number or contact"
      />
      <div className="my-3 max-h-[42dvh] divide-y divide-border overflow-y-auto">
        <PagedRegister
          rows={matches.toReversed()}
          label="Source documents"
          key={String(orders) + query}
        >
          {(rows) =>
            rows.map((row) => (
              <button
                key={row.id}
                className="flex w-full items-center gap-3 rounded-md px-1 py-3 text-left text-sm hover:bg-muted"
                onClick={() => select((orders ? "Bill from " : "Invoice from ") + row.number)}
              >
                <span className="min-w-0 flex-1 wrap-anywhere">
                  {row.party.name}
                  <small className="block text-xs text-muted-foreground">{row.number}</small>
                </span>
                <span className="tabular-nums">{money(row.total)}</span>
                <ArrowUpRight size={14} />
              </button>
            ))
          }
        </PagedRegister>
        {!matches.length && (
          <p role="status" className="py-3 text-sm text-muted-foreground">
            {orders ? "No matching confirmed orders." : "No matching active, accepted quotations."}
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Choose a document to fill the chat box. Send when ready.
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button variant="outline" onClick={() => open({ page: orders ? "orders" : "quotations" })}>
          {orders ? "View orders" : "View quotations"}
        </Button>
      </div>
    </Modal>
  );
}
