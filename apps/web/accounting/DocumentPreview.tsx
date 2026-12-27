import { ArrowUpRight, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Badge } from "./Common";
import { displayDate, type Invoice, type ScreenProps } from "./books";
import { formatPaise, netTotal, outstanding } from "./financialStatements";
import { canPost } from "./members";

export function DocumentPreview({
  doc,
  p,
  close,
}: {
  doc: Invoice;
  p: ScreenProps;
  close: () => void;
}) {
  const sale = doc.kind === "sale";
  const issued = doc.status === "issued";
  const balance = outstanding(doc);
  return (
    <aside
      aria-label={sale ? "Invoice preview" : "Bill preview"}
      className="max-h-[65dvh] min-w-0 overflow-auto rounded-xl border border-input bg-popover text-[13px] tabular-nums"
    >
      <header className="sticky top-0 flex items-center justify-between gap-2 border-b border-input bg-quiet px-4 py-1.5">
        <h2 className="font-semibold">{sale ? "Invoice preview" : "Bill preview"}</h2>
        <Button variant="ghost-muted" size="icon-sm" aria-label="Close preview" onClick={close}>
          <X />
        </Button>
      </header>
      <div className="grid gap-4 p-4 wrap-anywhere">
        <div aria-live="polite" aria-atomic="true">
          <div className="mb-1 flex items-start justify-between gap-2">
            <h3 className="text-base font-semibold">
              <bdi>{doc.number || "Draft"}</bdi>
            </h3>
            <Badge doc={doc} />
          </div>
          <bdi>{doc.party.name}</bdi>
          {doc.party.taxId && (
            <p className="mt-1 text-xs text-muted-foreground">{doc.party.taxId}</p>
          )}
        </div>
        {issued && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-quiet px-3 py-2">
            <span className="text-muted-foreground">{sale ? "To collect" : "To pay"}</span>
            <strong className="text-lg font-semibold tracking-tight">{formatPaise(balance)}</strong>
          </div>
        )}
        <dl className="grid grid-cols-2 gap-3 [&_dt]:mb-1 [&_dt]:text-xs [&_dt]:text-muted-foreground">
          <div>
            <dt>Document date</dt>
            <dd>{displayDate(doc.date)}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>{displayDate(doc.dueDate)}</dd>
          </div>
          {doc.reference && (
            <div className="col-span-2">
              <dt>Reference</dt>
              <dd>
                <bdi>{doc.reference}</bdi>
              </dd>
            </div>
          )}
        </dl>
        <section className="border-y border-border py-3">
          <h4 className="mb-3 text-xs text-muted-foreground">
            Items before tax · {doc.items.length}
          </h4>
          <ul className="grid gap-3">
            {doc.items.map((item, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- Read-only document lines can be identical.
              <li key={index} className="flex justify-between gap-4">
                <span className="min-w-0">
                  <bdi>{item.description}</bdi>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {item.quantity} {item.unit} × {formatPaise(item.rate)} · {item.taxBps / 100}%
                    GST
                  </span>
                </span>
                <span>{formatPaise(BigInt(item.quantity) * BigInt(item.rate))}</span>
              </li>
            ))}
          </ul>
        </section>
        <dl className="grid gap-2 [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&_dd]:text-right">
          <div>
            <dt>Subtotal</dt>
            <dd>{formatPaise(doc.subtotal)}</dd>
          </div>
          <div>
            <dt>Tax</dt>
            <dd>{formatPaise(doc.tax)}</dd>
          </div>
          <div className="font-medium">
            <dt>Document total</dt>
            <dd>{formatPaise(doc.total)}</dd>
          </div>
          {issued && (
            <>
              {!!doc.credited && (
                <>
                  <div>
                    <dt>{sale ? "Credit notes" : "Debit notes"}</dt>
                    <dd>{formatPaise(-doc.credited)}</dd>
                  </div>
                  <div>
                    <dt>Net total</dt>
                    <dd>{formatPaise(netTotal(doc))}</dd>
                  </div>
                </>
              )}
              <div>
                <dt>Paid / applied</dt>
                <dd>{formatPaise(-doc.paid)}</dd>
              </div>
            </>
          )}
        </dl>
        {doc.notes && (
          <p dir="auto" className="text-xs whitespace-pre-line text-muted-foreground">
            {doc.notes}
          </p>
        )}
      </div>
      <footer className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-input bg-popover p-3">
        <Button variant="outline" size="sm" onClick={() => p.go({ page: "invoice", id: doc.id })}>
          {sale ? "Open invoice" : "Open bill"} <ArrowUpRight />
        </Button>
        {balance > 0 && canPost(p.member) && (
          <Button size="sm" disabled={p.busy} onClick={() => p.pay(doc)}>
            {sale ? "Record payment" : "Pay bill"}
          </Button>
        )}
      </footer>
    </aside>
  );
}
