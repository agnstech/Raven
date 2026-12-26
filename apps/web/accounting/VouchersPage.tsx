import { DateField } from "./DateField";
import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { ArrowLeft, BookOpen, Plus, Search, Trash2, Undo2 } from "lucide-react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { displayDate, money as formatMoney, today, type ScreenProps } from "./books";
import {
  activeOpening,
  journalAccounts,
  openingAccounts,
  openingSide,
  type OpeningAccount,
  type Voucher,
  type VoucherAccount,
  type VoucherKind,
  type VoucherLine,
} from "./vouchers";
import { PagedRegister } from "./PagedRegister";
import { ControlSelect } from "./ControlSelect";
import { useConfirmation } from "./Common";
import { createDraftStore } from "./draftStore";
import "./accounts.css";
import "./vouchers.css";

const kinds = {
  expense: "Expense",
  transfer: "Transfer",
  capital: "Owner capital",
  opening: "Opening balance",
  journal: "Manual journal",
} satisfies Record<VoucherKind, string>;
const kindKeys = Object.keys(kinds) as VoucherKind[];
type DraftLine = {
  key: number;
  account: (typeof journalAccounts)[number];
  debit: string;
  credit: string;
};
type VoucherDraft = {
  kind: VoucherKind;
  date: string;
  cash: "Cash" | "Bank";
  opening: OpeningAccount;
  amount: string;
  memo: string;
  reference: string;
  rows: DraftLine[];
};
const drafts = createDraftStore<VoucherDraft>();

// Convert the digits directly so fractions never pass through floating-point arithmetic.
function paise(value: string) {
  const parts = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!parts) return NaN;
  const amount = Number(parts[1] + (parts[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : NaN;
}

// Keep the final paise exact even when dividing a large safe integer by 100 loses precision.
function money(amount: number) {
  const fraction = amount % 100;
  return fraction
    ? formatMoney(amount - fraction) + "." + String(fraction).padStart(2, "0")
    : formatMoney(amount);
}

function accounts(
  kind: Exclude<VoucherKind, "journal">,
  cash: "Cash" | "Bank",
  opening: OpeningAccount,
): [VoucherAccount, VoucherAccount] {
  switch (kind) {
    case "expense":
      return ["Expenses", cash];
    case "transfer":
      return [cash === "Cash" ? "Bank" : "Cash", cash];
    case "capital":
      return [cash, "Capital"];
    case "opening":
      return openingSide(opening) === "credit"
        ? ["Opening equity", opening]
        : [opening, "Opening equity"];
  }
}

function total(lines: VoucherLine[], side: "debit" | "credit") {
  return lines.reduce((sum, line) => sum + line[side], 0);
}

function Journal({ rows, setRows }: { rows: DraftLine[]; setRows: (rows: DraftLine[]) => void }) {
  const unused = journalAccounts.find((account) => !rows.some((row) => row.account === account));
  return (
    <div className="vo-journal">
      {rows.map((row, i) => {
        const update = (patch: Partial<DraftLine>) =>
          setRows(rows.map((r) => (r === row ? { ...r, ...patch } : r)));
        return (
          <div key={row.key} className="vo-line">
            <label>
              Account
              <ControlSelect
                value={row.account}
                aria-label={`Account ${i + 1}`}
                onChange={(e) => update({ account: e.target.value as DraftLine["account"] })}
              >
                {journalAccounts.map((account) => (
                  <option
                    key={account}
                    disabled={rows.some((r) => r !== row && r.account === account)}
                  >
                    {account}
                  </option>
                ))}
              </ControlSelect>
            </label>
            {(["debit", "credit"] as const).map((side) => {
              const label = side === "debit" ? "Debit" : "Credit";
              return (
                <label key={side}>
                  {label} (₹)
                  <input
                    aria-label={`${label} ${i + 1}`}
                    inputMode="decimal"
                    placeholder="—"
                    value={row[side]}
                    onChange={(e) => update({ [side]: e.target.value })}
                  />
                </label>
              );
            })}
            <button
              type="button"
              aria-label={`Remove line ${i + 1}`}
              className="ac-btn"
              disabled={rows.length <= 2}
              onClick={() => setRows(rows.filter((r) => r !== row))}
            >
              <Trash2 size={15} />
            </button>
          </div>
        );
      })}
      <div className="ac-row">
        <button
          type="button"
          className="ac-link"
          disabled={!unused}
          onClick={() => {
            if (unused)
              setRows([
                ...rows,
                {
                  key: Math.max(...rows.map((row) => row.key)) + 1,
                  account: unused,
                  debit: "",
                  credit: "",
                },
              ]);
          }}
        >
          <Plus size={15} />
          Add line
        </button>
        <small>Use each account once. Enter a debit or a credit on each line.</small>
      </div>
    </div>
  );
}

function Entry({ p, posted }: { p: ScreenProps; posted: (voucher: Voucher) => void }) {
  const companyId = p.books.company.id;
  const [form, setForm] = useState<VoucherDraft>(
    () =>
      drafts.get(companyId) ?? {
        kind: "expense",
        date: today(),
        cash: "Cash",
        opening: "Cash",
        amount: "",
        memo: "",
        reference: "",
        rows: [
          { key: 0, account: "Expenses", debit: "", credit: "" },
          { key: 1, account: "Bank", debit: "", credit: "" },
        ],
      },
  );
  const { kind, date, cash, opening, amount, memo, reference, rows } = form;
  const [error, fail] = useState("");
  function update(change: Partial<VoucherDraft>) {
    const next = { ...form, ...change };
    setForm(next);
    drafts.set(companyId, next);
    fail("");
  }
  const lock = p.books.company.lockedThrough;
  const locked = !!(date && lock && date <= lock);
  const duplicate = useMemo(
    () => kind === "opening" && activeOpening(p.books.vouchers, opening),
    [kind, p.books.vouchers, opening],
  );
  const pair = kind === "journal" ? null : accounts(kind, cash, opening);
  const lines: VoucherLine[] = pair
    ? [
        { account: pair[0], debit: paise(amount), credit: 0 },
        { account: pair[1], debit: 0, credit: paise(amount) },
      ]
    : rows.map((row) => ({
        account: row.account,
        debit: row.debit ? paise(row.debit) : 0,
        credit: row.credit ? paise(row.credit) : 0,
      }));
  const debit = total(lines, "debit");
  const credit = total(lines, "credit");
  const safe = Number.isSafeInteger(debit) && Number.isSafeInteger(credit);
  const invalid = lines.findIndex(
    ({ debit, credit }) => !((debit > 0 && credit === 0) || (credit > 0 && debit === 0)),
  );
  const balanced = safe && invalid < 0 && debit === credit;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (p.busy || locked || duplicate) return;
    if (!date || date > today()) return fail("Choose today or an earlier date.");
    if (!memo.trim()) return fail("Enter a memo for this voucher.");
    if (invalid >= 0)
      return fail(
        pair
          ? "Enter a positive amount with up to two decimal places."
          : `Line ${invalid + 1} needs one positive debit or credit with up to two decimal places.`,
      );
    if (!safe) return fail("The journal total is too large.");
    if (!balanced) return fail("Debits and credits must balance before posting.");
    fail("");
    try {
      const result = await p.save({
        type: "postVoucher",
        voucher: { kind, date, memo: memo.trim(), reference: reference.trim(), lines },
      });
      drafts.delete(companyId);
      const last = result.vouchers.at(-1);
      if (last) posted(last);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not post this voucher.");
    }
  }
  return (
    <form onSubmit={submit}>
      <fieldset className="vo-entry" disabled={p.busy}>
        <div className="ac-tabs" role="group" aria-label="Voucher type">
          {kindKeys.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                if (k !== kind) update({ kind: k });
              }}
            >
              {kinds[k]}
            </button>
          ))}
        </div>
        <div className="vo-fields">
          <label>
            Date
            <DateField
              required
              type="date"
              value={date}
              max={today()}
              onChange={(e) => update({ date: e.target.value })}
            />
          </label>
          <label>
            Memo
            <input
              required
              maxLength={500}
              dir="auto"
              value={memo}
              placeholder="What is this entry for?"
              onChange={(e) => update({ memo: e.target.value })}
            />
          </label>
          <label>
            Reference (optional)
            <input
              maxLength={200}
              dir="auto"
              value={reference}
              onChange={(e) => update({ reference: e.target.value })}
            />
          </label>
        </div>
        {pair ? (
          <div className="vo-simple">
            {kind === "opening" ? (
              <label>
                Opening account
                <ControlSelect
                  value={opening}
                  onChange={(e) => update({ opening: e.target.value as OpeningAccount })}
                >
                  {openingAccounts.map((account) => (
                    <option key={account}>{account}</option>
                  ))}
                </ControlSelect>
              </label>
            ) : (
              <label>
                {kind === "expense"
                  ? "Paid from"
                  : kind === "capital"
                    ? "Deposited into"
                    : "Transfer from"}
                <ControlSelect
                  value={cash}
                  onChange={(e) => update({ cash: e.target.value as "Cash" | "Bank" })}
                >
                  <option value="Cash">{kind === "transfer" ? "Cash → Bank" : "Cash"}</option>
                  <option value="Bank">{kind === "transfer" ? "Bank → Cash" : "Bank"}</option>
                </ControlSelect>
              </label>
            )}
            <label>
              Amount (₹)
              <input
                required
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(e) => update({ amount: e.target.value })}
              />
            </label>
          </div>
        ) : (
          <Journal rows={rows} setRows={(rows) => update({ rows })} />
        )}
        {locked && lock && (
          <p role="alert">Books are locked through {displayDate(lock)}. Choose a later date.</p>
        )}
        {duplicate && (
          <p role="alert">
            {opening} already has an opening balance on {displayDate(duplicate.date)}. Reverse it
            before entering a replacement.{" "}
            <button
              type="button"
              className="ac-link"
              onClick={() => p.go({ page: "vouchers", id: duplicate.id })}
            >
              View opening balance
            </button>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="ac-row vo-footer">
          <div className="ac-tools" role="status">
            <small>
              Debit <strong>{pair ? pair[0] : safe ? money(debit) : "—"}</strong>
            </small>
            <small>
              Credit <strong>{pair ? pair[1] : safe ? money(credit) : "—"}</strong>
            </small>
            {!pair &&
              (balanced ? (
                <span className="ac-tag Received">Balanced</span>
              ) : safe && debit !== credit ? (
                <span className="ac-tag Paid">
                  {money(Math.abs(debit - credit))} short on {debit > credit ? "credit" : "debit"}
                </span>
              ) : null)}
          </div>
          <button className="ac-btn primary" disabled={!!duplicate || locked} type="submit">
            Post voucher
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function Status({ voucher }: { voucher: Voucher }) {
  return voucher.reversed ? (
    <span className="ac-tag">Reversed</span>
  ) : (
    <span className="ac-tag Received">Posted</span>
  );
}

function Detail({ p, voucher: v }: { p: ScreenProps; voucher: Voucher }) {
  const { request, dialog } = useConfirmation();
  const [error, fail] = useState("");
  const lock = p.books.company.lockedThrough;
  const locked = !!lock && v.date <= lock;
  const amount = total(v.lines, "debit");
  function reverse() {
    if (p.busy || locked || v.reversed) return;
    request({
      title: "Reverse voucher?",
      description: (
        <>
          <strong className="text-foreground">
            {money(amount)} · {displayDate(v.date)}
          </strong>
          <bdi className="mt-1 mb-3 block">{v.memo}</bdi>
          This offsets the ledger entries on the original date. No money moves. You can’t undo this
          action.
        </>
      ),
      action: "Reverse voucher",
      destructive: true,
      onConfirm: reverseConfirmed,
    });
  }
  async function reverseConfirmed() {
    fail("");
    try {
      await p.save({ type: "reverseVoucher", id: v.id });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not reverse this voucher.");
    }
  }
  return (
    <>
      {dialog}
      <header className="ac-row">
        <div className="ac-tools">
          <h1>{kinds[v.kind]}</h1>
          <Status voucher={v} />
        </div>
        {!v.reversed && (
          <button className="ac-btn" disabled={p.busy || locked} onClick={reverse}>
            <Undo2 size={15} />
            Reverse voucher
          </button>
        )}
      </header>
      {!v.reversed && locked && lock && (
        <small>Reversal is unavailable because books are locked through {displayDate(lock)}.</small>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="vo-detail">
        <h2 dir="auto">{v.memo}</h2>
        <small>
          {displayDate(v.date)}
          {v.reference && (
            <>
              {" "}
              · Ref. <bdi>{v.reference}</bdi>
            </>
          )}
        </small>
      </div>
      {v.reversed && (
        <small role="status">
          These original entries have been reversed. Their net effect is zero.
        </small>
      )}
      <div className="ac-grid" tabIndex={0}>
        <table aria-label="Original voucher entries">
          <thead>
            <tr>
              <th>Account</th>
              <th className="ac-num">Debit</th>
              <th className="ac-num">Credit</th>
            </tr>
          </thead>
          <tbody>
            {v.lines.map((line) => (
              <tr key={line.account}>
                <td>{line.account}</td>
                <td className="ac-num">{line.debit ? money(line.debit) : "—"}</td>
                <td className="ac-num">{line.credit ? money(line.credit) : "—"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="ac-total">
              <td>Total</td>
              <td className="ac-num">{money(amount)}</td>
              <td className="ac-num">{money(total(v.lines, "credit"))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

const VoucherResults = memo(function VoucherResults({
  rows,
  open,
}: {
  rows: Voucher[];
  open: (id: string, trigger: HTMLButtonElement) => void;
}) {
  return (
    <PagedRegister label="Voucher register pages" rows={rows}>
      {(visible) => (
        <div className="ac-grid vo-table" role="region" aria-label="Voucher entries" tabIndex={0}>
          <table aria-label="Voucher register">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Memo / Reference</th>
                <th>Accounts</th>
                <th>Status</th>
                <th className="ac-num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((v) => (
                <tr key={v.id}>
                  <td>{displayDate(v.date)}</td>
                  <td>{kinds[v.kind]}</td>
                  <td className="ac-memo">
                    <button
                      className="ac-link"
                      dir="auto"
                      onClick={(event) => open(v.id, event.currentTarget)}
                    >
                      {v.memo}
                    </button>
                    {v.reference && <small dir="auto">{v.reference}</small>}
                  </td>
                  <td>{v.lines.map((line) => line.account).join(" · ")}</td>
                  <td>
                    <Status voucher={v} />
                  </td>
                  <td className="ac-num">{money(total(v.lines, "debit"))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PagedRegister>
  );
});

function voucherSearchText(v: Voucher) {
  return [v.memo, v.reference, kinds[v.kind], v.date, v.id, ...v.lines.map((line) => line.account)]
    .join(" ")
    .toLowerCase();
}

function Register({ p }: { p: ScreenProps }) {
  const { request, dialog } = useConfirmation();
  const companyId = p.books.company.id;
  const id = p.route.page === "vouchers" ? p.route.id : undefined;
  const vouchers = p.books.vouchers;
  const [adding, toggle] = useState(
    drafts.has(companyId) ||
      (!id && (!vouchers.length || (p.route.page === "vouchers" && !!p.route.create))),
  );
  const [lastCreate, setLastCreate] = useState(p.route);
  if (p.route.page === "vouchers" && p.route.create && p.route !== lastCreate) {
    setLastCreate(p.route);
    toggle(true);
  }
  const [query, search] = useState("");
  const [kind, filter] = useState("");
  const [status, show] = useState("All");
  const [from, start] = useState("");
  const [to, end] = useState("");
  const origin = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const open = useStableCallback((voucherId: string, trigger: HTMLButtonElement) => {
    origin.current = trigger;
    p.go({ page: "vouchers", id: voucherId });
  });
  // Restore the row after the shell resets scroll on navigation. Reversals can filter it out.
  useEffect(() => {
    if (id) {
      back.current?.focus({ preventScroll: true });
    } else if (origin.current) {
      const target = origin.current.isConnected ? origin.current : searchField.current;
      origin.current = null;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [id]);
  const selected = useMemo(
    () => (id ? vouchers.find((v) => v.id === id) : undefined),
    [vouchers, id],
  );
  const invalid = !!from && !!to && from > to;
  const normalized = query.trim().toLowerCase();
  const term = useDeferredValue(normalized);
  // Reversing the stable date order puts the latest posting first within each day.
  const ordered = useMemo(
    () => vouchers.toSorted((a, b) => a.date.localeCompare(b.date)).reverse(),
    [vouchers],
  );
  const searching = !!term;
  const searchText = useMemo(
    () => (searching ? ordered.map(voucherSearchText) : null),
    [ordered, searching],
  );
  const rows = useMemo(() => {
    if (invalid) return [];
    if (!kind && status === "All" && !from && !to && !term) return ordered;
    return ordered.filter(
      (v, index) =>
        (!kind || kind === v.kind) &&
        (status === "All" || status === (v.reversed ? "Reversed" : "Posted")) &&
        (!from || from <= v.date) &&
        (!to || to >= v.date) &&
        (!searchText || searchText[index]!.includes(term)),
    );
  }, [ordered, invalid, kind, status, from, to, term, searchText]);
  function reset() {
    search("");
    filter("");
    show("All");
    start("");
    end("");
  }
  function toggleEntry() {
    if (!adding || !drafts.has(companyId)) return toggle(!adding);
    request({
      title: "Discard this voucher?",
      description: "You’ll lose all unsaved voucher details and journal lines.",
      action: "Discard voucher",
      destructive: true,
      onConfirm: () => {
        drafts.delete(companyId);
        toggle(false);
      },
    });
  }
  return (
    <>
      {dialog}
      {id && (
        <>
          <button ref={back} className="ac-link" onClick={() => p.go({ page: "vouchers" })}>
            <ArrowLeft size={15} />
            Voucher register
          </button>
          {selected ? (
            <Detail p={p} key={id} voucher={selected} />
          ) : (
            <div className="ac-empty">
              <BookOpen />
              <h2>Voucher unavailable</h2>
              <p>Choose a voucher from this company’s register.</p>
            </div>
          )}
        </>
      )}
      <div hidden={!!id} className="vo-register" aria-busy={normalized !== term}>
        <header className="ac-row">
          <h1>Vouchers</h1>
          <button
            className={adding ? "ac-btn" : "ac-btn primary"}
            aria-expanded={adding}
            disabled={p.busy}
            onClick={toggleEntry}
          >
            {adding ? (
              "Cancel"
            ) : (
              <>
                <Plus size={16} />
                New voucher
              </>
            )}
          </button>
        </header>
        {adding && (
          <Entry
            p={p}
            posted={(voucher) => {
              toggle(false);
              reset();
              p.go({ page: "vouchers", id: voucher.id });
            }}
          />
        )}
        {vouchers.length ? (
          <>
            <div className="ac-row">
              <div className="ac-tools">
                <div className="ac-tabs" role="group" aria-label="Voucher status">
                  {["All", "Posted", "Reversed"].map((s) => (
                    <button key={s} aria-pressed={status === s} onClick={() => show(s)}>
                      {s}
                    </button>
                  ))}
                </div>
                <ControlSelect
                  aria-label="Filter by type"
                  value={kind}
                  onChange={(e) => filter(e.target.value)}
                >
                  <option value="">All types</option>
                  {kindKeys.map((k) => (
                    <option key={k} value={k}>
                      {kinds[k]}
                    </option>
                  ))}
                </ControlSelect>
              </div>
              <label className="ac-search">
                <Search size={16} />
                <input
                  ref={searchField}
                  type="search"
                  aria-label="Search vouchers"
                  placeholder="Memo, reference or account"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            </div>
            <div className="ac-tools">
              <label>
                From
                <DateField
                  type="date"
                  value={from}
                  max={to}
                  onChange={(e) => start(e.target.value)}
                />
              </label>
              <label>
                To
                <DateField
                  type="date"
                  value={to}
                  min={from}
                  onChange={(e) => end(e.target.value)}
                />
              </label>
              {(query || kind || status !== "All" || from || to) && (
                <button className="ac-link" onClick={reset}>
                  Clear filters
                </button>
              )}
              {invalid && <span role="alert">End date must be on or after start date.</span>}
            </div>
            {!invalid &&
              (rows.length ? (
                <VoucherResults
                  key={JSON.stringify([kind, status, from, to, term])}
                  rows={rows}
                  open={open}
                />
              ) : (
                <div className="ac-empty">
                  <BookOpen />
                  <h2>No matching vouchers</h2>
                  <p>Try another search or clear the filters.</p>
                </div>
              ))}
          </>
        ) : (
          !adding && (
            <div className="ac-empty">
              <BookOpen />
              <h2>No vouchers yet</h2>
              <p>Record an expense, transfer, owner deposit, opening balance or manual journal.</p>
            </div>
          )
        )}
      </div>
    </>
  );
}

export function VouchersPage(p: ScreenProps) {
  return (
    <section className="ac">
      <Register key={p.books.company.id} p={p} />
    </section>
  );
}
