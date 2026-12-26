import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FileText, Printer, ReceiptText } from "lucide-react";
import { Button } from "~/components/ui/button";
import type { Advance } from "./advances";
import { Logo } from "./Branding";
import { Modal } from "./Common";
import {
  displayDate,
  type Details,
  type Party,
  type Payment,
  type Posting,
  type ScreenProps,
} from "./books";
import { formatPaise, ledgerEntries, trialBalance } from "./financialStatements";
import "./partyDocuments.css";

type Books = ScreenProps["books"];
type ReceiptProps = { books: Books; payment: Payment & { type?: string } };
type StatementProps = { books: Books; party: Party; from: string; to: string };

function amount(value: bigint | number) {
  return formatPaise(value) + (BigInt(value) % 100n ? "" : ".00");
}

function balance(value: bigint) {
  return amount(value < 0n ? -value : value) + (value > 0n ? " Dr" : value < 0n ? " Cr" : "");
}

export function advancePostingLabel(posting: Posting, advance?: Advance) {
  const side =
    advance?.kind === "sale" ? "Customer " : advance?.kind === "purchase" ? "Supplier " : "";
  if (posting.advanceEventId) {
    if (posting.invoiceId)
      return posting.reversesAdvanceId ? "Advance application reversal" : "Advance applied";
    return posting.reversesAdvanceId ? "Advance refund reversal" : "Advance refund";
  }
  return (
    (side ? side + "advance" : "Advance") + (posting.reversesAdvanceId ? " reversal" : " recorded")
  );
}

function Contact({ details }: { details: Details }) {
  return (
    <>
      <strong className="pd-name">{details.name}</strong>
      {details.address && <p className="whitespace-pre-line">{details.address}</p>}
      {(details.phone || details.email) && (
        <p>{[details.phone, details.email].filter(Boolean).join(" · ")}</p>
      )}
      {details.taxId && <p>GSTIN {details.taxId}</p>}
    </>
  );
}

function Preview({
  company,
  title,
  date,
  party,
  role,
  summary,
  children,
  close,
}: {
  company: Books["company"];
  title: string;
  date: string;
  party: Party;
  role: string;
  summary: ReactNode;
  children: ReactNode;
  close: () => void;
}) {
  const sheet = (
    <article className="pd-sheet">
      <header className="pd-pair">
        <div>
          <Logo template={company.template} />
          <Contact details={company} />
        </div>
        <div>
          <h2>{title}</h2>
          <p>{date}</p>
        </div>
      </header>
      <section className="pd-pair">
        <div>
          <div className="pd-label">{role}</div>
          <Contact details={party} />
        </div>
        <div>{summary}</div>
      </section>
      {children}
    </article>
  );
  return createPortal(
    <>
      <Modal title={title} wide close={close}>
        <div className="pd-toolbar mb-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">A4 portrait · INR</span>
          <Button data-initial-focus onClick={() => window.print()}>
            <Printer /> Print / Save PDF
          </Button>
        </div>
        <div
          className="overflow-auto rounded-md"
          tabIndex={0}
          role="region"
          aria-label={title + " preview"}
        >
          {sheet}
        </div>
      </Modal>
      <div className="pd-print" aria-hidden="true">
        {sheet}
      </div>
    </>,
    document.body,
  );
}

export function PaymentReceipt({ books, payment }: ReceiptProps) {
  const [open, setOpen] = useState(false);
  const received = payment.type
    ? payment.type === "Received"
    : books.invoices.find((i) => i.id === payment.invoiceId)?.kind === "sale";
  const title =
    (received ? "Payment receipt" : "Payment advice") +
    (payment.batchId ? " · All allocations" : "");
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={title}
        title={title}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <ReceiptText />
      </Button>
      {open && <ReceiptPreview books={books} payment={payment} close={() => setOpen(false)} />}
    </>
  );
}

function ReceiptPreview({ books, payment, close }: ReceiptProps & { close: () => void }) {
  const invoices = new Map(books.invoices.map((i) => [i.id, i]));
  const invoice = invoices.get(payment.invoiceId);
  if (!invoice)
    return (
      <Modal title="Payment unavailable" close={close}>
        Invoice not found.
      </Modal>
    );
  const received = invoice.kind === "sale";
  const party = books.parties.find((p) => p.id === payment.partyId) ?? invoice.party;
  const lines = payment.batchId
    ? books.payments.filter((p) => p.batchId === payment.batchId)
    : [payment];
  const total = lines.reduce((sum, p) => sum + (p.reversed ? 0n : BigInt(p.amount)), 0n);
  const reversed = lines.some((p) => p.reversed);
  return (
    <Preview
      company={books.company}
      party={party}
      title={received ? "Payment receipt" : "Payment advice"}
      date={displayDate(payment.date)}
      role={received ? "Received from · Customer" : "Paid to · Supplier"}
      close={close}
      summary={
        <>
          <div className="pd-label">{received ? "Amount received" : "Amount paid"}</div>
          <strong className="pd-amount">{amount(total)}</strong>
          {reversed && (
            <strong className="pd-reversed">
              {total ? "Partially reversed" : "Fully reversed"}
            </strong>
          )}
        </>
      }
    >
      <div className="pd-meta">
        <div>
          <span className="pd-label">Mode</span>
          {payment.method === "bank" ? "Bank" : "Cash"}
        </div>
        {payment.reference && (
          <div>
            <span className="pd-label">Reference</span>
            {payment.reference}
          </div>
        )}
        <div>
          <span className="pd-label">{payment.batchId ? "Batch ID" : "Payment ID"}</span>
          {payment.batchId || payment.id}
        </div>
      </div>
      <table aria-label="Invoice allocations">
        <thead>
          <tr>
            <th>Invoice date</th>
            <th>{received ? "Sales invoice" : "Purchase bill"}</th>
            <th>Status</th>
            <th className="pd-num">Allocation</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const doc = invoices.get(line.invoiceId);
            return (
              <tr key={line.id}>
                <td>{doc ? displayDate(doc.date) : "—"}</td>
                <td>
                  {doc?.number || line.invoiceId}
                  {doc?.reference && <small>Ref. {doc.reference}</small>}
                </td>
                <td className={line.reversed ? "pd-reversed" : ""}>
                  {line.reversed ? "Reversed" : "Active"}
                </td>
                <td className="pd-num">{amount(line.amount)}</td>
              </tr>
            );
          })}
          <tr className="pd-total">
            <th scope="row" colSpan={3}>
              Active total
            </th>
            <td className="pd-num">{amount(total)}</td>
          </tr>
        </tbody>
      </table>
      {reversed && <p className="pd-note">The active total excludes reversed allocations.</p>}
    </Preview>
  );
}

export function PartyStatement(props: StatementProps) {
  const [open, setOpen] = useState(false);
  const invalid = !!props.to && props.from > props.to;
  return (
    <>
      <Button
        variant="outline"
        disabled={invalid}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <FileText /> Print statement
      </Button>
      {open && !invalid && <StatementPreview {...props} close={() => setOpen(false)} />}
    </>
  );
}

const advanceSections = [
  { account: "Other liabilities", title: "Customer advances", direction: -1n },
  { account: "Other assets", title: "Supplier advances", direction: 1n },
] as const;

function statementAdvanceLedger(
  lines: Posting[],
  account: (typeof advanceSections)[number]["account"],
  from: string,
  to: string,
) {
  return ledgerEntries(
    lines.filter((line) => line.advanceId && line.account === account),
    { from, to },
  );
}

function AdvanceStatement({
  section,
  ledger,
  advances,
}: {
  section: (typeof advanceSections)[number];
  ledger: ReturnType<typeof statementAdvanceLedger>;
  advances: Map<string, Advance>;
}) {
  const { title, direction } = section;
  const { opening, closing, debit, credit, rows } = ledger;
  const customer = direction < 0n;
  return (
    <section className="pd-statement-section">
      <h3>
        {title} · {section.account}
      </h3>
      <table aria-label={title}>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Activity</th>
            <th scope="col" className="pd-num">
              Increase
            </th>
            <th scope="col" className="pd-num">
              Decrease
            </th>
            <th scope="col" className="pd-num">
              Unallocated
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="pd-opening">
            <th scope="row" colSpan={4}>
              Opening unallocated
            </th>
            <td className="pd-num">{amount(direction * opening)}</td>
          </tr>
          {rows.map((line) => {
            const advance = line.advanceId ? advances.get(line.advanceId) : undefined;
            const event = advance?.events.find((item) => item.id === line.advanceEventId);
            const funding = line.advanceEventId ? event : advance;
            const method =
              funding && "method" in funding ? (funding.method === "bank" ? "Bank" : "Cash") : "";
            const increase = customer ? line.credit : line.debit;
            const decrease = customer ? line.debit : line.credit;
            return (
              <tr key={line.id}>
                <td>{displayDate(line.date)}</td>
                <td>
                  {line.memo || advancePostingLabel(line, advance)}
                  <small>
                    {[method, line.advanceId && "Advance " + line.advanceId.slice(0, 8)]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </td>
                <td className="pd-num">{increase ? amount(increase) : "—"}</td>
                <td className="pd-num">{decrease ? amount(decrease) : "—"}</td>
                <td className="pd-num">{amount(direction * line.balance)}</td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr>
              <td colSpan={5}>No advance activity in this period.</td>
            </tr>
          )}
          <tr className="pd-total">
            <th scope="row" colSpan={2}>
              Period totals &amp; closing unallocated
            </th>
            <td className="pd-num">{amount(customer ? credit : debit)}</td>
            <td className="pd-num">{amount(customer ? debit : credit)}</td>
            <td className="pd-num">{amount(direction * closing)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function StatementPreview({
  books,
  party,
  from,
  to,
  close,
}: StatementProps & { close: () => void }) {
  const partyLines = books.postings.filter((posting) => posting.partyId === party.id);
  const lines = partyLines.filter((p) => p.account === "Receivables" || p.account === "Payables");
  const { opening, closing, rows, debit, credit } = ledgerEntries(lines, { from, to });
  const accounts = trialBalance(lines, { from, to });
  const receivables = accounts.get("Receivables");
  const payables = accounts.get("Payables");
  const payments = new Map(books.payments.map((p) => [p.id, p]));
  const advances = new Map(books.advances?.map((advance) => [advance.id, advance]));
  const advanceLedgers = advanceSections.map((section) => ({
    section,
    ledger: statementAdvanceLedger(partyLines, section.account, from, to),
  }));
  const period =
    from && to
      ? displayDate(from) + " – " + displayDate(to)
      : from
        ? "From " + displayDate(from)
        : to
          ? "Through " + displayDate(to)
          : "All dates";
  const role = party.role === "both" ? "Customer & supplier" : party.role;
  return (
    <Preview
      company={books.company}
      party={party}
      title="Statement of account"
      date={period}
      role={role}
      close={close}
      summary={
        <div className="pd-statement-summary">
          <div>
            <span className="pd-label">Closing invoice and bill balances</span>
            <dl>
              <div>
                <dt>Customer invoices due</dt>
                <dd>{balance(receivables?.closing ?? 0n)}</dd>
              </div>
              <div>
                <dt>Supplier bills due</dt>
                <dd>{balance(payables?.closing ?? 0n)}</dd>
              </div>
            </dl>
          </div>
          <div>
            <span className="pd-label">Closing unallocated advances</span>
            <dl>
              {advanceLedgers.map(({ section, ledger }) => (
                <div key={section.account}>
                  <dt>{section.title}</dt>
                  <dd>{amount(section.direction * ledger.closing)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      }
    >
      <section className="pd-statement-section">
        <h3>Invoice and bill activity</h3>
        <table aria-label="Invoice and bill activity">
          <thead>
            <tr>
              <th>Date</th>
              <th>Particulars</th>
              <th className="pd-num">Debit</th>
              <th className="pd-num">Credit</th>
              <th className="pd-num">Net balance</th>
            </tr>
          </thead>
          <tbody>
            <tr className="pd-opening">
              <th scope="row" colSpan={4}>
                Opening balance
              </th>
              <td className="pd-num">{balance(opening)}</td>
            </tr>
            {rows.map((line) => {
              const payment = line.advanceId ? undefined : payments.get(line.groupId);
              return (
                <tr key={line.id}>
                  <td>{displayDate(line.date)}</td>
                  <td>
                    {line.memo}
                    <small>
                      {line.account === "Receivables" ? "Customer" : "Supplier"}
                      {line.advanceId &&
                        " · " + advancePostingLabel(line, advances.get(line.advanceId))}
                      {payment && (payment.method === "bank" ? " · Bank" : " · Cash")}
                      {payment?.reference && " · " + payment.reference}
                    </small>
                  </td>
                  <td className="pd-num">{line.debit ? amount(line.debit) : "—"}</td>
                  <td className="pd-num">{line.credit ? amount(line.credit) : "—"}</td>
                  <td className="pd-num">{balance(line.balance)}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={5}>No invoice or bill activity in this period.</td>
              </tr>
            )}
            <tr className="pd-total">
              <th scope="row" colSpan={2}>
                Period totals &amp; net closing balance
              </th>
              <td className="pd-num">{amount(debit)}</td>
              <td className="pd-num">{amount(credit)}</td>
              <td className="pd-num">{balance(closing)}</td>
            </tr>
          </tbody>
        </table>
      </section>
      {advanceLedgers.map(
        ({ section, ledger }) =>
          (ledger.rows.length > 0 || ledger.opening !== 0n) && (
            <AdvanceStatement
              key={section.account}
              section={section}
              ledger={ledger}
              advances={advances}
            />
          ),
      )}
      <p className="pd-note">
        In the books of {books.company.name}, Dr means receivable and Cr means payable. Applying an
        advance reduces the invoice or bill balance and the unallocated advance.
      </p>
    </Preview>
  );
}
