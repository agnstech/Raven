import { RegisterSummary } from "./RegisterSummary";
import { Users, ArrowLeftRight } from "lucide-react";
import { SalesTerms } from "./billingTerms";
import { canPost } from "./members";
import { LedgerExport as Export } from "./LedgerExport";
import { DateField } from "./DateField";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  FileInput,
  Plus,
  Search,
  BookOpen,
  Pencil,
} from "lucide-react";
import { InlineButton } from "~/components/ui/button";
import {
  displayDate,
  today,
  type ScreenProps,
  type Invoice,
  type Party,
  type Posting,
} from "./books";
import { status } from "./Common";
import { availableAdvance, type Advance } from "./advances";
import {
  financialStatement,
  statementPostings,
  financialYears,
  formatPaise as money,
  ledgerEntries,
  outstanding as due,
  trialBalance,
  trialTotals,
  type Report,
} from "./financialStatements";
import {
  accountGroups,
  systemAccounts,
  type AccountGroup,
  type CustomAccount,
  type VoucherKind,
} from "./vouchers";
import { ControlSelect } from "./ControlSelect";
import { PagedRegister } from "./PagedRegister";
import { advancePostingLabel, PartyStatement, PaymentReceipt } from "./PartyDocuments";
import "./accounts.css";

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="ac-row">
      <h1>{title}</h1>
      <div className="ac-tools">{children}</div>
    </header>
  );
}
function Tabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: T[];
  value: T;
  onChange: (s: T) => void;
}) {
  return (
    <div className="ac-tabs">
      {options.map((x) => (
        <button key={x} aria-pressed={x === value} onClick={() => onChange(x)}>
          {x}
        </button>
      ))}
    </div>
  );
}
function Find({ label, value, set }: { label: string; value: string; set: (s: string) => void }) {
  return (
    <label className="ac-search">
      <Search size={16} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
function Empty({
  title,
  detail,
  children,
}: {
  title: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <div className="ac-empty">
      <BookOpen size={24} />
      <h2>{title}</h2>
      <p>{detail}</p>
      <div className="ac-tools">{children}</div>
    </div>
  );
}
function Grid({
  headers,
  children,
  numeric = [],
  register,
}: {
  register?: "contacts" | "payments";
  headers: string[];
  children: ReactNode;
  numeric?: string[];
}) {
  return (
    <div className="ac-grid" tabIndex={0} data-register={register}>
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} className={numeric.includes(h) ? "ac-num" : ""} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function usePeriod(month?: string, postings?: Posting[], asOf = false) {
  const now = today();
  const years = useMemo(() => postings && financialYears(postings, now), [postings, now]);
  const [preset, choose] = useState(month ? "custom" : "all");
  const [fromValid, setFromValid] = useState(true);
  const [toValid, setToValid] = useState(true);
  const [resetKey, setResetKey] = useState(0);
  const [custom, setCustom] = useState(() => {
    if (!month) return { from: "", to: "" };
    const date = new Date(month + "-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    return { from: month + "-01", to: date.toISOString().slice(0, 10) };
  });
  const { from, to } =
    preset === "all"
      ? { from: "", to: "" }
      : (years?.find((year) => year.from === preset) ?? custom);
  function edit(from: string, to: string) {
    setCustom({ from, to });
    choose("custom");
  }
  function selectPreset(next: string) {
    choose(next);
    setResetKey((key) => key + 1);
  }
  const reset = () => selectPreset("all");
  const reversed = !!(from && to && from > to);
  const invalid = !fromValid || !toValid || reversed;
  return {
    from,
    to,
    reset,
    invalid,
    includes: ({ date }: { date: string }) => (!from || date >= from) && (!to || date <= to),
    controls: (
      <div className="ac-tools">
        {years && (
          <ControlSelect
            aria-label="Financial year"
            value={preset}
            onChange={(e) => selectPreset(e.target.value)}
          >
            <option value="all">All dates</option>
            {years.map((year) => (
              <option key={year.from} value={year.from}>
                {year.label}
              </option>
            ))}
            <option value="custom">Custom dates</option>
          </ControlSelect>
        )}
        <label>
          From{" "}
          <DateField
            key={resetKey}
            type="date"
            value={from}
            max={to}
            onValidityChange={setFromValid}
            onChange={(e) => edit(e.target.value, to)}
          />
        </label>
        <label>
          {asOf ? "As of" : "To"}{" "}
          <DateField
            key={resetKey}
            onValidityChange={setToValid}
            type="date"
            min={from}
            value={to}
            onChange={(e) => edit(from, e.target.value)}
          />
        </label>
        {(invalid || (!years && (from || to))) && (
          <button className="ac-link" onClick={reset}>
            All dates
          </button>
        )}
        {reversed && <span role="alert">End date must be on or after start date.</span>}
      </div>
    ),
  };
}
function matches(q: string, ...fields: string[]) {
  return fields.join(" ").toLowerCase().includes(q.trim().toLowerCase());
}
function byDate(a: { date: string }, b: { date: string }) {
  return a.date.localeCompare(b.date);
}
function balances(invoices: Invoice[]) {
  const totals = new Map<string, { sale: number; purchase: number }>();
  for (const i of invoices) {
    const b = totals.get(i.partyId) ?? { sale: 0, purchase: 0 };
    b[i.kind] += due(i);
    totals.set(i.partyId, b);
  }
  return (id: string) => totals.get(id) ?? { sale: 0, purchase: 0 };
}
const advanceKinds = ["sale", "purchase"] as const;
const advanceNames = { sale: "Customer advances", purchase: "Supplier advances" };
function supportsAdvance(party: Party, kind: Advance["kind"]) {
  return party.role === "both" || party.role === (kind === "sale" ? "customer" : "supplier");
}
function advanceTotals(advances: Advance[]) {
  const totals = { sale: 0n, purchase: 0n };
  for (const advance of advances) totals[advance.kind] += BigInt(availableAdvance(advance));
  return totals;
}
function links({ books, go }: ScreenProps) {
  const parties = new Map(books.parties.map((p) => [p.id, p.name])),
    numbers = new Map(books.invoices.map((i) => [i.id, i.number]));
  const party = (id: string) => parties.get(id) ?? "Unknown contact";
  const number = (id: string) => numbers.get(id) ?? "—";
  return {
    party,
    number,
    contact: (id: string) => (
      <button className="ac-link" onClick={() => go({ page: "party", id })}>
        {party(id)}
      </button>
    ),
    invoice: (id: string) => (
      <button className="ac-link" onClick={() => go({ page: "invoice", id })}>
        {number(id)}
      </button>
    ),
  };
}
function NewInvoice({ p, party }: { p: ScreenProps; party?: Party | undefined }) {
  if (p.member?.role === "viewer") return null;
  return (
    <>
      {(["sale", "purchase"] as const).map((kind) =>
        party?.role === (kind === "sale" ? "supplier" : "customer") ? null : (
          <button
            key={kind}
            className="ac-btn primary"
            onClick={() => p.go({ page: "compose", kind, ...(party ? { partyId: party.id } : {}) })}
          >
            <Plus size={15} />
            New {kind}
          </button>
        ),
      )}
    </>
  );
}
function Contacts(p: ScreenProps) {
  const [unsettled, setUnsettled] = useState(false);
  const [q, set] = useState(""),
    [tab, change] = useState("All");
  const balance = useMemo(() => balances(p.books.invoices), [p.books.invoices]);
  const role = tab === "Customers" ? "customer" : tab === "Suppliers" ? "supplier" : undefined;
  const rows = p.books.parties
    .filter(
      (x) =>
        (!role || x.role === "both" || x.role === role) &&
        (!unsettled ||
          (role !== "supplier" && balance(x.id).sale > 0) ||
          (role !== "customer" && balance(x.id).purchase > 0)) &&
        matches(q, x.name, x.phone, x.email, x.taxId, x.address),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const totals = useMemo(() => {
    let receivable = 0n,
      payable = 0n;
    for (const party of p.books.parties) {
      const amounts = balance(party.id);
      receivable += BigInt(amounts.sale);
      payable += BigInt(amounts.purchase);
    }
    return { receivable, payable };
  }, [balance, p.books.parties]);

  const add = canPost(p.member) && (
    <button className="ac-btn primary" onClick={() => p.editParty(undefined, undefined, role)}>
      <Plus size={16} />
      Add contact
    </button>
  );
  return (
    <>
      <Heading title="Contacts">
        {canPost(p.member) && (
          <button className="ac-btn" disabled={p.busy} onClick={() => p.go({ page: "import" })}>
            <FileInput size={16} /> Import contacts
          </button>
        )}
        <Export
          name="contacts"
          rows={[
            ["Name", "Role", "Phone", "Email", "Tax ID", "Address", "Receivable", "Payable"],
            ...rows.map((x) => [
              x.name,
              x.role,
              x.phone,
              x.email,
              x.taxId,
              x.address,
              balance(x.id).sale,
              balance(x.id).purchase,
            ]),
          ]}
        />
        {add}
      </Heading>
      {!!p.books.parties.length && (
        <RegisterSummary
          label="All contacts and outstanding invoices"
          items={[
            {
              label: "All contacts",
              icon: Users,
              tone: "purple",
              value: p.books.parties.length.toLocaleString("en-IN"),
              selected: tab === "All" && !unsettled && !q,
              action: () => {
                change("All");
                setUnsettled(false);
                set("");
              },
            },
            {
              label: "Invoice receivables",
              icon: ArrowDownLeft,
              tone: "mint",
              value: money(totals.receivable),
              selected: tab === "Customers" && unsettled && !q,
              action: () => {
                change("Customers");
                setUnsettled(true);
                set("");
              },
            },
            {
              label: "Bill payables",
              icon: ArrowUpRight,
              tone: "amber",
              value: money(totals.payable),
              selected: tab === "Suppliers" && unsettled && !q,
              action: () => {
                change("Suppliers");
                setUnsettled(true);
                set("");
              },
            },
          ]}
        />
      )}
      <div className="ac-row">
        <Tabs options={["All", "Customers", "Suppliers"]} value={tab} onChange={change} />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={unsettled}
            onChange={(e) => setUnsettled(e.target.checked)}
          />
          Outstanding only
        </label>
        <small role="status">
          {rows.length} of {p.books.parties.length}
        </small>
        <Find label="Search contacts" value={q} set={set} />
      </div>
      {rows.length ? (
        <PagedRegister key={JSON.stringify([tab, q, unsettled])} label="Contact pages" rows={rows}>
          {(visible) => (
            <Grid
              register="contacts"
              headers={["Name", "Type", "Phone", "Receivable", "Payable"]}
              numeric={["Receivable", "Payable"]}
            >
              {visible.map((x) => (
                <tr key={x.id}>
                  <td>
                    <button className="ac-person" onClick={() => p.go({ page: "party", id: x.id })}>
                      <span>{Array.from(x.name)[0]?.toUpperCase()}</span>
                      <div>
                        {x.name}
                        <small>{[x.taxId, x.email].filter(Boolean).join(" · ")}</small>
                      </div>
                    </button>
                  </td>
                  <td>
                    <span className="ac-tag">{x.role}</span>
                  </td>
                  <td data-empty={!x.phone || undefined}>{x.phone || "—"}</td>
                  <td className="ac-num" data-label="To collect">
                    {balance(x.id).sale ? (
                      money(balance(x.id).sale)
                    ) : (
                      <span className="text-muted-foreground">{money(0)}</span>
                    )}
                  </td>
                  <td className="ac-num" data-label="To pay">
                    {balance(x.id).purchase ? (
                      money(balance(x.id).purchase)
                    ) : (
                      <span className="text-muted-foreground">{money(0)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </Grid>
          )}
        </PagedRegister>
      ) : q || unsettled ? (
        <Empty
          title="No matching contacts"
          detail={
            unsettled
              ? "Turn off Outstanding only to include settled contacts."
              : "Try another name, phone, email, address or tax ID."
          }
        >
          <button
            className="ac-btn"
            onClick={() => {
              set("");
              setUnsettled(false);
              change("All");
            }}
          >
            Clear filters
          </button>
        </Empty>
      ) : (
        <Empty
          title={role ? "No " + tab.toLowerCase() + " yet" : "Add your first contact"}
          detail="Keep invoices, payment history and balances together for each contact."
        >
          {add}
        </Empty>
      )}
    </>
  );
}
function Profile({ p, party }: { p: ScreenProps; party: Party }) {
  const [tab, change] = useState("Invoices");
  const [pricing, showPricing] = useState(false);
  const period = usePeriod(undefined, p.books.postings);
  const invoices = p.books.invoices.filter((i) => i.partyId === party.id);
  const rows = invoices.filter(period.includes).sort(byDate).reverse();
  const b = balances(invoices)(party.id);
  const advances = (p.books.advances ?? []).filter((advance) => advance.partyId === party.id);
  const available = advanceTotals(advances);
  const applications = new Map<string, number>();
  for (const advance of advances) {
    if (advance.reversed) continue;
    for (const event of advance.events) {
      if (event.type === "apply" && !event.reversed) {
        applications.set(event.invoiceId, (applications.get(event.invoiceId) ?? 0) + event.amount);
      }
    }
  }
  return (
    <>
      <button className="ac-link" onClick={() => p.go({ page: "contacts" })}>
        <ArrowLeft size={14} />
        Contacts
      </button>
      {pricing && canPost(p.member) && party.role !== "supplier" && (
        <SalesTerms key={party.id} p={p} party={party} close={() => showPricing(false)} />
      )}
      <Heading title={party.name}>
        {party.role !== "supplier" && canPost(p.member) && (
          <button className="ac-btn" onClick={() => showPricing(true)}>
            Pricing &amp; credit
          </button>
        )}
        <button className="ac-btn" disabled={!canPost(p.member)} onClick={() => p.editParty(party)}>
          <Pencil size={14} />
          Edit contact
        </button>
        <button className="ac-btn" onClick={() => p.go({ page: "advances", partyId: party.id })}>
          Advances
        </button>
        <NewInvoice p={p} party={party} />
      </Heading>
      <div className="ac-profile">
        <div>
          <span className="ac-tag">{party.role}</span>
          {Object.entries({
            email: party.email,
            phone: party.phone,
            tax: party.taxId && "GSTIN · " + party.taxId,
            address: party.address,
          }).map(([name, value]) => (value ? <p key={name}>{value}</p> : null))}
        </div>
        {(["sale", "purchase"] as const).map((kind) => (
          <div key={kind}>
            <span>
              {kind === "sale" ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
              {kind === "sale" ? "Unpaid sales invoices" : "Unpaid purchase bills"}
            </span>
            <strong>{money(b[kind])}</strong>
            {b[kind] > 0 && (
              <InlineButton
                disabled={p.busy || !canPost(p.member)}
                onClick={() => p.go({ page: "allocate", kind, partyId: party.id })}
              >
                {kind === "sale" ? "Allocate receipt" : "Allocate payment"}
              </InlineButton>
            )}
          </div>
        ))}
      </div>
      <div className="ac-advance-balances" aria-label="Current unallocated advances" role="group">
        {advanceKinds
          .filter(
            (kind) =>
              supportsAdvance(party, kind) || advances.some((advance) => advance.kind === kind),
          )
          .map((kind) => (
            <div key={kind}>
              <span>{advanceNames[kind]} available</span>
              <strong>{money(available[kind])}</strong>
              <div className="ac-tools">
                {supportsAdvance(party, kind) && (
                  <InlineButton
                    disabled={p.busy || !canPost(p.member)}
                    onClick={() =>
                      p.go({ page: "advances", create: true, partyId: party.id, kind })
                    }
                  >
                    Record advance
                  </InlineButton>
                )}
                {advances.some((advance) => advance.kind === kind) && (
                  <InlineButton onClick={() => p.go({ page: "advances", partyId: party.id, kind })}>
                    View advances
                  </InlineButton>
                )}
              </div>
            </div>
          ))}
      </div>
      <div className="ac-row">
        <Tabs options={["Invoices", "Statement"]} value={tab} onChange={change} />
        <div className="ac-tools">
          {period.controls}
          {tab === "Statement" && !period.invalid && (
            <PartyStatement books={p.books} party={party} from={period.from} to={period.to} />
          )}
        </div>
      </div>
      {!period.invalid &&
        (tab === "Statement" ? (
          <Entries p={p} party={party} period={period} />
        ) : rows.length ? (
          <>
            <div className="ac-row">
              <h2>Invoice history</h2>
              <Export
                name="invoice-history"
                rows={[
                  [
                    "Date",
                    "Number",
                    "Type",
                    "Status",
                    "Total",
                    "Invoice payments",
                    "Advance applied",
                    "Credit / debit notes",
                    "Outstanding",
                  ],
                  ...rows.map((i) => [
                    i.date,
                    i.number,
                    i.kind,
                    status(i),
                    i.total,
                    i.paid - (applications.get(i.id) ?? 0),
                    applications.get(i.id) ?? 0,
                    i.credited ?? 0,
                    due(i),
                  ]),
                ]}
              />
            </div>
            <Grid
              headers={[
                "Date",
                "Invoice",
                "Type",
                "Status",
                "Total",
                "Payments",
                "Advance applied",
                "Notes",
                "Outstanding",
                "Action",
              ]}
              numeric={["Total", "Payments", "Advance applied", "Notes", "Outstanding"]}
            >
              {rows.map((i) => {
                const applied = applications.get(i.id) ?? 0;
                const paid = i.paid - applied;
                return (
                  <tr key={i.id}>
                    <td>{displayDate(i.date)}</td>
                    <td>
                      <button
                        className="ac-link"
                        onClick={() => p.go({ page: "invoice", id: i.id })}
                      >
                        {i.number || "Draft"}
                      </button>
                    </td>
                    <td className="capitalize">{i.kind}</td>
                    <td>
                      <span className="ac-tag">{status(i)}</span>
                    </td>
                    <td className="ac-num">{money(i.total)}</td>
                    <td className="ac-num">{paid ? money(paid) : "—"}</td>
                    <td className="ac-num">{applied ? money(applied) : "—"}</td>
                    <td className="ac-num">{i.credited ? money(i.credited) : "—"}</td>
                    <td className="ac-num">{money(due(i))}</td>
                    <td>
                      {due(i) > 0 && (
                        <div className="ac-source">
                          <button
                            className="ac-link"
                            disabled={p.busy || !canPost(p.member)}
                            onClick={() => p.pay(i)}
                          >
                            {i.kind === "sale" ? "Receive" : "Pay"}
                          </button>
                          {available[i.kind] > 0n && (
                            <button
                              className="ac-link"
                              disabled={p.busy || !canPost(p.member)}
                              onClick={() => p.go({ page: "advances", invoiceId: i.id })}
                            >
                              Apply advance
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </Grid>
          </>
        ) : (
          <Empty
            title="No invoices in this period"
            detail="New sales and purchases for this contact appear here."
          >
            {period.from || period.to ? (
              <button className="ac-btn" onClick={period.reset}>
                All dates
              </button>
            ) : (
              <NewInvoice p={p} party={party} />
            )}
          </Empty>
        ))}
    </>
  );
}
function signed(value: bigint) {
  return money(value < 0n ? -value : value) + (value > 0n ? " Dr" : value < 0n ? " Cr" : "");
}
function BalanceSummary({
  title,
  opening,
  movement,
  closing,
}: {
  title: string;
  opening: ReactNode;
  movement: ReactNode;
  closing: ReactNode;
}) {
  return (
    <section className="ac-summary">
      <h2>{title}</h2>
      <dl>
        <div>
          <dt>Opening</dt>
          <dd>{opening}</dd>
        </div>
        <div>
          <dt>Movement</dt>
          <dd>{movement}</dd>
        </div>
        <div>
          <dt>Closing</dt>
          <dd>{closing}</dd>
        </div>
      </dl>
    </section>
  );
}
function TrialSummary({ balances }: { balances: ReturnType<typeof trialBalance> }) {
  const { opening, movement, closing } = trialTotals(balances);
  const sides = ({ debit, credit }: typeof opening) => (
    <>
      <span>{money(debit)} Dr</span> <span>{money(credit)} Cr</span>
    </>
  );
  return (
    <BalanceSummary
      title="Trial balance · all accounts"
      opening={sides(opening)}
      movement={sides(movement)}
      closing={sides(closing)}
    />
  );
}
const voucherNames: Record<VoucherKind, string> = {
  expense: "Expense",
  transfer: "Transfer",
  capital: "Owner capital",
  opening: "Opening balance",
  journal: "Manual journal",
};
type Period = ReturnType<typeof usePeriod>;
function Entries({
  p,
  party,
  account,
  period,
  select,
}: {
  p: ScreenProps;
  party?: Party | undefined;
  account?: string | undefined;
  period: Period;
  select?: (account: string) => void;
}) {
  const l = links(p);
  const { advances: advanceList, vouchers: voucherList, notes: noteList, postings } = p.books;
  const vouchers = useMemo(() => new Map(voucherList.map((v) => [v.id, v])), [voucherList]);
  const notes = useMemo(() => new Map(noteList.map((n) => [n.id, n])), [noteList]);
  const advances = useMemo(
    () => new Map(advanceList?.map((advance) => [advance.id, advance])),
    [advanceList],
  );
  function voucherLabel(id: string) {
    const voucher = vouchers.get(id);
    if (!voucher) return "Voucher " + id.slice(0, 8);
    return voucherNames[voucher.kind] + " · " + (voucher.reference || id.slice(0, 8));
  }
  function voucherStatus({ voucherId, groupId }: Posting) {
    if (!voucherId) return "";
    if (groupId !== voucherId) return "Reversal";
    return vouchers.get(voucherId)?.reversed ? "Reversed" : "Posted";
  }
  function source(line: Posting) {
    if (line.advanceId) {
      const id = line.advanceId;
      return (
        <div className="ac-source">
          <button className="ac-link" onClick={() => p.go({ page: "advances", id })}>
            {advancePostingLabel(line, advances.get(id))}
          </button>
          {line.invoiceId && l.invoice(line.invoiceId)}
        </div>
      );
    }
    const note = notes.get(line.groupId);
    if (note) {
      return (
        <div className="ac-source">
          {l.invoice(line.invoiceId)}
          <button className="ac-link" onClick={() => p.go({ page: "notes", id: note.id })}>
            {note.number}
            {note.reversed ? " · Reversed" : ""}
          </button>
        </div>
      );
    }
    const id = line.voucherId;
    if (!id) return line.invoiceId ? l.invoice(line.invoiceId) : "—";
    const status = voucherStatus(line);
    return (
      <div className="ac-source">
        <button className="ac-link" onClick={() => p.go({ page: "vouchers", id })}>
          {voucherLabel(id)}
        </button>
        {status !== "Posted" && <small>{status}</small>}
      </div>
    );
  }
  function csvSource(line: Posting) {
    if (line.advanceId) {
      return [
        advancePostingLabel(line, advances.get(line.advanceId)),
        line.invoiceId && l.number(line.invoiceId),
      ]
        .filter(Boolean)
        .join(" · ");
    }
    return line.voucherId ? voucherLabel(line.voucherId) : l.number(line.invoiceId);
  }
  const running = !!(account || party);
  const { from, to } = period;
  const { opening, closing, debit, credit, rows, hasPrior } = useMemo(() => {
    const lines = party
      ? postings.filter(
          (x) =>
            x.partyId === party.id && (x.account === "Receivables" || x.account === "Payables"),
        )
      : account
        ? postings.filter((x) => x.account === account)
        : postings;
    return {
      ...ledgerEntries(lines, { from, to }, running),
      hasPrior: running && !!from && lines.some((x) => x.date < from),
    };
  }, [postings, party, account, from, to, running]);
  const headers = [
    "Date",
    "Source",
    ...(party ? [] : ["Contact"]),
    ...(account ? [] : ["Account"]),
    "Memo",
    "Debit",
    "Credit",
    ...(running ? ["Balance"] : []),
  ];
  const edge = (label: string, value: bigint) => (
    <tr className="ac-total">
      <td colSpan={headers.length - 3}>{label}</td>
      <td className="ac-num">{label === "Closing balance" && money(debit)}</td>
      <td className="ac-num">{label === "Closing balance" && money(credit)}</td>
      <td className="ac-num">{signed(value)}</td>
    </tr>
  );
  const csvEdge = (label: string, value: bigint) => [
    party?.name ?? account ?? "",
    label,
    ...Array<string>(headers.length - 2).fill(""),
    value,
    ...(party ? [] : ["", ""]),
  ];
  if (!rows.length && !(running && hasPrior))
    return <NoEntries p={p} party={party} period={period} />;
  return (
    <>
      {account && (
        <BalanceSummary
          title={account}
          opening={signed(opening)}
          movement={signed(debit - credit)}
          closing={signed(closing)}
        />
      )}
      <div className="ac-row">
        <div>
          <h2>
            {party ? "Invoice and bill activity" : account ? "Account entries" : "Journal entries"}
          </h2>
          {running && (
            <small>
              {party ? "Dr means receivable. Cr means payable. " : ""}CSV shows credits as negative
              balances.
            </small>
          )}
        </div>
        <Export
          name={party ? "statement" : account || "journal"}
          rows={() => [
            [
              running ? "Contact or account" : "Event",
              ...headers,
              ...(party ? [] : ["Voucher ID", "Voucher entry"]),
            ],
            ...(running ? [csvEdge("Opening balance", opening)] : []),
            ...rows.map((x) => [
              party?.name ?? account ?? x.groupId,
              x.date,
              csvSource(x),
              ...(party ? [] : [x.partyId ? l.party(x.partyId) : ""]),
              ...(account ? [] : [x.account]),
              x.memo,
              x.debit,
              x.credit,
              ...(x.balance === undefined ? [] : [x.balance]),
              ...(party ? [] : [x.voucherId ?? "", voucherStatus(x)]),
            ]),
            ...(running ? [csvEdge("Closing balance", closing)] : []),
          ]}
        />
      </div>
      {!rows.length ? (
        <Grid headers={headers} numeric={["Debit", "Credit", "Balance"]}>
          {edge("Opening balance", opening)}
          {edge("Closing balance", closing)}
        </Grid>
      ) : (
        <PagedRegister key={[account, from, to].join("/")} label="Ledger pages" rows={rows}>
          {(visible) => (
            <Grid headers={headers} numeric={["Debit", "Credit", "Balance"]}>
              {running && visible[0] === rows[0] && edge("Opening balance", opening)}
              {visible.map((x, index) => (
                <tr
                  key={x.id}
                  className={
                    !running && index && visible[index - 1]?.groupId === x.groupId ? "ac-sub" : ""
                  }
                >
                  <td>{displayDate(x.date)}</td>
                  <td>{source(x)}</td>
                  {!party && <td>{x.partyId ? l.contact(x.partyId) : "—"}</td>}
                  {!account && (
                    <td>
                      {select ? (
                        <button className="ac-link" onClick={() => select(x.account)}>
                          {x.account}
                        </button>
                      ) : (
                        x.account
                      )}
                    </td>
                  )}
                  <td className="ac-memo">{x.memo}</td>
                  <td className="ac-num">{x.debit ? money(x.debit) : "—"}</td>
                  <td className="ac-num">{x.credit ? money(x.credit) : "—"}</td>
                  {x.balance !== undefined && <td className="ac-num">{signed(x.balance)}</td>}
                </tr>
              ))}
              {visible.at(-1) === rows.at(-1) &&
                (running ? (
                  edge("Closing balance", closing)
                ) : (
                  <tr className="ac-total">
                    <td colSpan={headers.length - 2}>Period totals</td>
                    <td className="ac-num">{money(debit)}</td>
                    <td className="ac-num">{money(credit)}</td>
                  </tr>
                ))}
            </Grid>
          )}
        </PagedRegister>
      )}
    </>
  );
}
function NoEntries({
  p,
  party,
  period,
}: {
  p: ScreenProps;
  party?: Party | undefined;
  period: Period;
}) {
  return (
    <Empty
      title={party ? "No invoice or bill activity" : "No ledger entries"}
      detail={
        party
          ? "Issued documents, notes, invoice payments and advance applications appear here."
          : "Post a voucher, issue an invoice or record a payment to see entries here."
      }
    >
      {period.from || period.to ? (
        <button className="ac-btn" onClick={period.reset}>
          All dates
        </button>
      ) : (
        <>
          {!party && (
            <button className="ac-btn" onClick={() => p.go({ page: "vouchers" })}>
              Vouchers
            </button>
          )}
          <NewInvoice p={p} party={party} />
        </>
      )}
    </Empty>
  );
}
function Trial({
  p,
  period,
  select,
  sums,
}: {
  p: ScreenProps;
  period: Period;
  select: (account: string) => void;
  sums: ReturnType<typeof trialBalance>;
}) {
  const rows = Array.from(sums, ([account, s]) => {
    const close = s.closing;
    return {
      account,
      values: [
        s.opening > 0n ? s.opening : 0n,
        s.opening < 0n ? -s.opening : 0n,
        s.debit,
        s.credit,
        close > 0n ? close : 0n,
        close < 0n ? -close : 0n,
      ],
    };
  }).sort((a, b) => a.account.localeCompare(b.account));
  const headers = [
    "Account",
    "Opening Dr",
    "Opening Cr",
    "Period debit",
    "Period credit",
    "Closing Dr",
    "Closing Cr",
  ];
  const totals = headers
    .slice(1)
    .map((_, i) => rows.reduce((sum, r) => sum + (r.values[i] ?? 0n), 0n));
  if (!rows.length) return <NoEntries p={p} period={period} />;
  return (
    <>
      <div className="ac-row">
        <small>
          Choose an account to inspect its entries. Opening balances include all earlier postings,
          including income and expenses.
        </small>
        <Export
          name="trial-balance"
          rows={[headers, ...rows.map((r) => [r.account, ...r.values]), ["Totals", ...totals]]}
        />
      </div>
      <Grid headers={headers} numeric={headers.slice(1)}>
        {rows.map((r) => (
          <tr key={r.account}>
            <td>
              <button className="ac-link" onClick={() => select(r.account)}>
                {r.account}
              </button>
            </td>
            {r.values.map((v, i) => (
              <td className="ac-num" key={headers[i + 1]}>
                {money(v)}
              </td>
            ))}
          </tr>
        ))}
        <tr className="ac-total">
          <td>Totals</td>
          {totals.map((value, i) => (
            <td className="ac-num" key={headers[i + 1]}>
              {money(value)}
            </td>
          ))}
        </tr>
      </Grid>
    </>
  );
}
function Reports(p: ScreenProps) {
  const { books } = p;
  const [detail, inspect] = useState("");
  const [tab, change] = useState<Report>("Profit & loss");
  const balance = tab === "Balance sheet";
  const period = usePeriod(undefined, books.postings, balance);
  const gst = tab === "GST summary";
  const { from, to } = period;
  const { rows, summary } = useMemo(
    () => financialStatement(books.postings, { from, to }, tab),
    [books.postings, from, to, tab],
  );
  const entries = useMemo(
    () => (detail ? statementPostings(books.postings, { from, to }, tab, detail) : []),
    [detail, books.postings, tab, from, to],
  );
  const note = balance
    ? "The start date sets the opening balance. The balance sheet includes all ledger entries through the end date. Stock valuation estimates are available in Inventory."
    : gst
      ? "Recorded tax includes credit and debit notes on their posting dates. Credit eligibility, tax payable and return filing require separate review."
      : "Sales and purchases include note adjustments on their posting dates. Purchases are expensed in full. Stock quantities do not affect profit.";
  const range = (period.from || "First entry") + " to " + (period.to || "latest entry");
  return (
    <>
      <Heading title="Financial reports">{period.controls}</Heading>
      <div className="ac-row">
        <Tabs<Report>
          options={["Profit & loss", "Balance sheet", "GST summary"]}
          value={tab}
          onChange={(value) => {
            inspect("");
            change(value);
          }}
        />
        {!period.invalid && summary && !detail && (
          <Export
            name={balance ? "balance-sheet" : gst ? "gst-summary" : "profit-loss"}
            rows={[
              [books.company.name, tab],
              [range, note],
              ["Summary (INR)", "Opening", "Movement", "Closing"],
              [summary.label, summary.opening, summary.movement, summary.closing],
              ["Account", "INR"],
              ...rows.map(([label, value]) => [label, value]),
            ]}
          />
        )}
      </div>
      {!period.invalid && summary && (
        <BalanceSummary
          title={summary.label}
          opening={money(summary.opening)}
          movement={money(summary.movement)}
          closing={money(summary.closing)}
        />
      )}
      {!period.invalid && detail && (
        <>
          <div className="ac-row">
            <button className="ac-link" onClick={() => inspect("")}>
              <ArrowLeft size={15} /> Back to {tab}
            </button>
            <h2>
              {detail} · {entries.length} postings ·{" "}
              {balance ? "Through " + (to || "latest entry") : range}
            </h2>
            {entries.length > 0 && (
              <Export
                name={
                  balance ? "balance-sheet-postings" : gst ? "gst-postings" : "profit-loss-postings"
                }
                rows={() => [
                  [books.company.name, tab, detail],
                  [balance ? "Through " + (to || "latest entry") : range],
                  ["Date", "Account", "Memo", "Debit (INR)", "Credit (INR)"],
                  ...entries.map((line) => [
                    line.date,
                    line.account,
                    line.memo,
                    line.debit,
                    line.credit,
                  ]),
                ]}
              />
            )}
          </div>
          {entries.length ? (
            <PagedRegister
              key={[detail, from, to].join("/")}
              label="Statement postings"
              rows={entries}
            >
              {(visible) => (
                <Grid
                  headers={["Date", "Account", "Memo", "Debit", "Credit"]}
                  numeric={["Debit", "Credit"]}
                >
                  {visible.map((line) => (
                    <tr key={line.id}>
                      <td>{displayDate(line.date)}</td>
                      <td>{line.account}</td>
                      <td className="ac-memo">{line.memo}</td>
                      <td className="ac-num">{line.debit ? money(line.debit) : "—"}</td>
                      <td className="ac-num">{line.credit ? money(line.credit) : "—"}</td>
                    </tr>
                  ))}
                </Grid>
              )}
            </PagedRegister>
          ) : (
            <small>No postings in this range.</small>
          )}
        </>
      )}
      {!period.invalid &&
        !detail &&
        (rows.length ? (
          <>
            <div className="surface ac-statement">
              <h2>
                {tab} <span>· {balance ? "As of " + (period.to || "latest entry") : range}</span>
              </h2>
              <p>{note}</p>
              <Grid headers={["Account", "Amount (INR)"]} numeric={["Amount (INR)"]}>
                {rows.map(([label, value, total]) => (
                  <tr key={label} className={total ? "ac-total" : undefined}>
                    <td>
                      {total || label === "Cumulative profit / loss" ? (
                        label
                      ) : (
                        <button className="ac-link" onClick={() => inspect(label)}>
                          {label}
                        </button>
                      )}
                    </td>
                    <td className="ac-num">{money(value)}</td>
                  </tr>
                ))}
              </Grid>
            </div>
          </>
        ) : (
          <Empty
            title="No entries in this period"
            detail="Post a voucher, issue an invoice or change the date range."
          />
        ))}
    </>
  );
}
const systemGroups = {
  Cash: "Assets",
  Bank: "Assets",
  Receivables: "Assets",
  "Input tax": "Assets",
  "Other assets": "Assets",
  "Other liabilities": "Liabilities",
  Payables: "Liabilities",
  "Output tax": "Liabilities",
  "Opening equity": "Equity",
  Capital: "Equity",
  Purchases: "Costs",
  Expenses: "Costs",
  Sales: "Income",
  "Other income": "Income",
} satisfies Record<(typeof systemAccounts)[number], string>;

function AccountChart({
  p,
  select,
  sums,
}: {
  p: ScreenProps;
  select: (name: string) => void;
  sums: ReturnType<typeof trialBalance> | null;
}) {
  const [query, search] = useState("");
  const [adding, showForm] = useState(false);
  const [name, rename] = useState("");
  const [group, setGroup] = useState<AccountGroup>("Expenses");
  const [error, fail] = useState("");
  const [notice, announce] = useState("");
  const custom = p.books.customAccounts ?? [];
  const accounts: { name: string; group: string; account?: CustomAccount }[] = [
    ...custom
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map((account) => ({ name: account.name, group: account.group, account })),
    ...systemAccounts.map((name) => ({ name, group: systemGroups[name] })),
  ];
  const visible = accounts.filter((item) =>
    matches(
      query,
      item.name,
      item.group,
      !item.account ? "system" : item.account.archived ? "archived" : "custom",
    ),
  );
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (p.busy) return;
    fail("");
    announce("");
    try {
      await p.save({ type: "createAccount", name, group });
      search("");
      showForm(false);
      rename("");
      announce(name.trim() + " added. Choose it when entering a voucher.");
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to add this account.");
    }
  }
  async function toggle(account: CustomAccount) {
    if (p.busy) return;
    fail("");
    announce("");
    try {
      await p.save({ type: "setAccountArchived", id: account.id, archived: !account.archived });
      announce(
        account.name +
          (account.archived ? " restored." : " archived. Prior entries remain in your reports."),
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to change the account.");
    }
  }
  return (
    <>
      <div className="ac-row">
        <Find label="Search accounts or groups" value={query} set={search} />
        <div className="ac-tools">
          <button
            className="ac-btn"
            disabled={!canPost(p.member)}
            onClick={() => p.go({ page: "vouchers", create: true })}
          >
            New voucher
          </button>
          {!p.member && !adding && (
            <button
              className="ac-btn primary"
              disabled={p.busy}
              onClick={() => {
                fail("");
                announce("");
                showForm(true);
              }}
            >
              <Plus size={15} />
              New account
            </button>
          )}
        </div>
      </div>
      {adding && (
        <form className="ac-summary ac-create" onSubmit={create}>
          <div className="ac-tools">
            <label>
              Account name
              <input
                type="text"
                value={name}
                required
                maxLength={80}
                disabled={p.busy}
                onChange={(event) => rename(event.target.value)}
                placeholder="e.g. Office rent"
              />
            </label>
            <label>
              Report group
              <ControlSelect
                disabled={p.busy}
                value={group}
                onChange={(event) => setGroup(event.target.value as AccountGroup)}
              >
                {accountGroups.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </ControlSelect>
            </label>
            <button type="submit" className="ac-btn primary" disabled={!name.trim() || p.busy}>
              Create account
            </button>
            <button
              type="button"
              className="ac-btn"
              disabled={p.busy}
              onClick={() => {
                showForm(false);
                rename("");
                fail("");
              }}
            >
              Cancel
            </button>
          </div>
          <small>
            Names and groups are permanent. Archive an account to hide it from new vouchers.
          </small>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!visible.length ? (
        <Empty title="No matching accounts" detail="Try a different name or group." />
      ) : (
        <PagedRegister key={query} label="Chart of accounts pages" rows={visible}>
          {(rows) => (
            <Grid
              headers={["Account", "Group", "Status", "Closing balance", "Action"]}
              numeric={["Closing balance"]}
            >
              {rows.map(({ name, group, account }) => (
                <tr key={name}>
                  <td>
                    <button className="ac-link ac-account-name" onClick={() => select(name)}>
                      {name}
                    </button>
                  </td>
                  <td>{group}</td>
                  <td>{!account ? "System" : account.archived ? "Archived" : "Custom"}</td>
                  <td className="ac-num">{sums ? signed(sums.get(name)?.closing ?? 0n) : "—"}</td>
                  <td>
                    {account && !p.member && (
                      <button
                        className="ac-link"
                        disabled={p.busy}
                        aria-label={(account.archived ? "Restore " : "Archive ") + name}
                        onClick={() => void toggle(account)}
                      >
                        {account.archived ? "Restore" : "Archive"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </Grid>
          )}
        </PagedRegister>
      )}
    </>
  );
}

function Ledger(p: ScreenProps) {
  const route = p.route.page === "ledger" ? p.route : undefined;
  const [tab, change] = useState(
      route?.chart ? "Chart of accounts" : route?.account ? "Account ledger" : "Journal",
    ),
    [account, set] = useState(route?.account ?? "");
  const period = usePeriod(undefined, p.books.postings);
  const { from, to, invalid } = period;
  const postings = p.books.postings;
  const sums = useMemo(
    () => (tab === "Account ledger" || invalid ? null : trialBalance(postings, { from, to })),
    [tab, invalid, postings, from, to],
  );
  const { accounts, defaultAccount } = useMemo(() => {
    const posted = new Set(postings.map((line) => line.account));
    const accounts = [
      ...new Set([
        ...systemAccounts,
        ...(p.books.customAccounts ?? []).map((item) => item.name),
        ...posted,
      ]),
    ].sort();
    return { accounts, defaultAccount: accounts.find((name) => posted.has(name)) ?? accounts[0] };
  }, [p.books.customAccounts, postings]);
  const current = accounts.includes(account) ? account : defaultAccount;
  const activity = useMemo(() => {
    if (invalid || tab !== "Account ledger") return null;
    return trialBalance(
      postings.filter((line) => line.account === current),
      { from, to },
    ).get(current ?? "");
  }, [invalid, tab, postings, current, from, to]);
  function selectAccount(name: string) {
    set(name);
    change("Account ledger");
  }
  return (
    <>
      <Heading title="General ledger">{period.controls}</Heading>
      <div className="ac-row">
        <Tabs
          options={["Journal", "Account ledger", "Trial balance", "Chart of accounts"]}
          value={tab}
          onChange={change}
        />
        {tab === "Account ledger" && current && (
          <ControlSelect
            aria-label="Ledger account"
            value={current}
            onChange={(e) => set(e.target.value)}
          >
            {accounts.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </ControlSelect>
        )}
      </div>
      {activity && (
        <div className="ac-row">
          <small>
            Period debits <b>{money(activity.debit)}</b> · Period credits{" "}
            <b>{money(activity.credit)}</b>
          </small>
        </div>
      )}
      {tab !== "Chart of accounts" && sums && sums.size > 0 && <TrialSummary balances={sums} />}
      {tab === "Chart of accounts" ? (
        <AccountChart p={p} sums={sums} select={selectAccount} />
      ) : (
        !period.invalid &&
        (tab === "Trial balance" && sums ? (
          <Trial p={p} period={period} select={selectAccount} sums={sums} />
        ) : (
          <Entries
            p={p}
            period={period}
            account={tab === "Journal" ? undefined : current}
            select={selectAccount}
          />
        ))
      )}
    </>
  );
}
function Payments(p: ScreenProps) {
  const [tab, change] = useState("Active"),
    [q, set] = useState("");
  const period = usePeriod(p.route.page === "payments" ? p.route.month : undefined),
    l = links(p);
  const invoices = new Map(p.books.invoices.map((i) => [i.id, i]));
  const reversed = tab === "Reversed";
  const rows = p.books.payments
    .filter((x) => !!x.reversed === reversed && period.includes(x))
    .map((x) => ({ ...x, type: invoices.get(x.invoiceId)?.kind === "sale" ? "Received" : "Paid" }))
    .filter(
      (x) =>
        (tab === "Active" || reversed || x.type === tab) &&
        matches(
          q,
          l.party(x.partyId),
          l.number(x.invoiceId),
          x.reference,
          x.method,
          x.date,
          money(x.amount, "csv"),
        ),
    )
    .sort(byDate)
    .reverse();
  const received = rows.reduce(
    (sum, row) => (row.type === "Received" ? sum + BigInt(row.amount) : sum),
    0n,
  );
  const paid = rows.reduce(
    (sum, row) => (row.type === "Paid" ? sum + BigInt(row.amount) : sum),
    0n,
  );
  const headers = ["Date", "Contact", "Invoice", "Direction", "Account", "Reference", "Amount"];
  return (
    <>
      <Heading title="Invoice payments">
        <button className="ac-btn" onClick={() => p.go({ page: "advances" })}>
          Advances
        </button>
        {!reversed && !period.invalid && (
          <Export
            name="invoice-payments"
            rows={[
              headers,
              ...rows.map((x) => [
                x.date,
                l.party(x.partyId),
                l.number(x.invoiceId),
                x.type,
                x.method,
                x.reference,
                x.amount,
              ]),
            ]}
          />
        )}
        <button
          className="ac-btn primary"
          disabled={p.busy || !canPost(p.member)}
          onClick={() => p.go({ page: "allocate" })}
        >
          <Plus size={16} />
          New payment
        </button>
      </Heading>
      <small>
        Apply a payment to one or more invoices or bills. Record expenses and transfers in{" "}
        <button className="ac-link" onClick={() => p.go({ page: "vouchers" })}>
          Vouchers
        </button>
        .
      </small>
      <div className="ac-row">
        <Tabs options={["Active", "Received", "Paid", "Reversed"]} value={tab} onChange={change} />
        {!period.invalid && (
          <small role="status">
            {rows.length} {rows.length === 1 ? "payment" : "payments"}
          </small>
        )}
        <Find label="Search payments" value={q} set={set} />
      </div>
      {period.controls}
      {!period.invalid && !reversed && rows.length > 0 && (
        <RegisterSummary
          label="Matching invoice payments"
          items={[
            { label: "Received", icon: ArrowDownLeft, tone: "mint", value: money(received) },
            { label: "Paid", icon: ArrowUpRight, tone: "amber", value: money(paid) },
            {
              label: "Net movement",
              icon: ArrowLeftRight,
              tone: "blue",
              value: money(received - paid),
            },
          ]}
        />
      )}
      {!period.invalid &&
        (rows.length ? (
          <Grid register="payments" headers={[...headers, "Print"]} numeric={["Amount"]}>
            {rows.map((x) => (
              <tr key={x.id}>
                <td>{displayDate(x.date)}</td>
                <td>{l.contact(x.partyId)}</td>
                <td>{l.invoice(x.invoiceId)}</td>
                <td>
                  <span className={"ac-tag " + x.type}>
                    {x.type === "Received" ? (
                      <ArrowDownLeft size={14} />
                    ) : (
                      <ArrowUpRight size={14} />
                    )}
                    {x.type}
                  </span>
                </td>
                <td className="capitalize">{x.method}</td>
                <td>{x.reference || "—"}</td>
                <td className="ac-num">
                  {x.reversed ? <s>{money(x.amount)}</s> : money(x.amount)}
                </td>
                <td className="pd-action">
                  <PaymentReceipt books={p.books} payment={x} />
                </td>
              </tr>
            ))}
          </Grid>
        ) : q || tab !== "Active" || period.from || period.to ? (
          <Empty title="No matching payments" detail="Try another period or clear the filters.">
            <button
              className="ac-btn"
              onClick={() => {
                period.reset();
                change("Active");
                set("");
              }}
            >
              Clear filters
            </button>
          </Empty>
        ) : p.books.invoices.some((i) => due(i) > 0) ? (
          <Empty
            title="No active payments"
            detail="Use New payment to settle open invoices or bills."
          />
        ) : (
          <Empty
            title="No outstanding invoices"
            detail="Issue a sale or purchase to record a payment."
          >
            <NewInvoice p={p} />
          </Empty>
        ))}
    </>
  );
}
export function Accounts(p: ScreenProps) {
  const route = p.route;
  const party = route.page === "party" ? p.books.parties.find((x) => x.id === route.id) : undefined;
  return (
    <section className="ac" key={p.books.company.id}>
      {route.page === "contacts" ? (
        <Contacts {...p} />
      ) : route.page === "party" ? (
        party ? (
          <Profile key={party.id} p={p} party={party} />
        ) : (
          <Empty title="Contact unavailable" detail="Choose another contact from your directory.">
            <button className="ac-btn" onClick={() => p.go({ page: "contacts" })}>
              View contacts
            </button>
          </Empty>
        )
      ) : route.page === "reports" ? (
        <Reports {...p} />
      ) : route.page === "ledger" ? (
        <Ledger
          key={route.chart ? "chart" : route.account ? "account-" + route.account : "ledger"}
          {...p}
        />
      ) : route.page === "payments" ? (
        <Payments key={route.month} {...p} />
      ) : null}
    </section>
  );
}
