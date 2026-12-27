import { formatPaise } from "./financialStatements";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { money, today, type ScreenProps } from "./books";
import {
  duesHeader,
  stockHeader,
  openingRegister,
  planMigration,
  type MigrationCommand,
} from "./migration";

export function MigrationPanel(p: ScreenProps) {
  const [date, setDate] = useState(today);
  const [csv, setCsv] = useState("");
  const [message, setMessage] = useState("");
  const [reading, setReading] = useState(false);
  const [id, select] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [account, setAccount] = useState<"Bank" | "Cash">("Bank");
  const [review, setReview] = useState<{
    command: MigrationCommand;
    revision: number;
    plan: ReturnType<typeof planMigration>;
  }>();
  const rows = openingRegister(p.books.postings);
  const party = (key: string) => p.books.parties.find((x) => x.id === key)?.name;
  function preview() {
    setMessage("");
    try {
      const command: MigrationCommand = id
        ? { type: "importMigration", action: "settle", date, id, amount, reference, account }
        : { type: "importMigration", action: "import", date, csv };
      if (date <= (p.books.company.lockedThrough ?? ""))
        throw new Error("Choose an unlocked date.");
      setReview({ command, revision: p.books.revision, plan: planMigration(p.books, command) });
    } catch (e) {
      setMessage(String(e));
    }
  }
  async function save() {
    if (!review || p.busy || review.revision !== p.books.revision) return;
    try {
      await p.save(review.command);
      setCsv("");
      select("");
      setAmount("");
      setReference("");
      setMessage("Saved to " + p.books.company.name);
    } catch (e) {
      setMessage(String(e));
    }
    setReview(undefined);
  }
  const plan = review?.plan;
  const s = plan?.settlement;
  return (
    <details className="oi-panel">
      <summary>
        BUSY / Tally opening stock and unpaid documents ({rows.filter((r) => r.left).length} open)
      </summary>
      <div className="grid gap-3 py-3">
        <p>
          Normalize each export to one UTF-8 template (500 rows, 1 MiB). Use decimal rupees and
          YYYY-MM-DD dates. Back up before importing. There is no batch undo.
        </p>
        <p>
          Stock creates new SKUs with whole quantities, unit costs, selling rates and GST
          percentages. Record stock value once in a separate asset opening. Inventory alone makes no
          ledger entry.
        </p>
        <p>
          For dues, use customer or supplier and the exact contact name. Enter only unpaid amounts
          from before the opening date. Exclude these from other openings. This register is separate
          from invoice ageing and GST. Record completed transfers here.
        </p>
        <div className="ac-row">
          {[stockHeader, duesHeader].map((header, i) => (
            <a
              key={header}
              className="ac-btn"
              download={i ? "dues.csv" : "stock.csv"}
              href={"data:text/csv;charset=utf-8," + encodeURIComponent(header + "\r\n")}
            >
              {i ? "Unpaid documents" : "Opening stock"} template
            </a>
          ))}
        </div>
        {rows.length > 0 && (
          <div className="ac-grid max-h-64 overflow-auto">
            <table>
              <thead>
                <tr>
                  <th>Contact</th>
                  <th>Reference</th>
                  <th>Original date</th>
                  <th>Due</th>
                  <th>Opening</th>
                  <th>Remaining</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{party(r.partyId)}</td>
                    <td>{r.reference}</td>
                    <td>{r.original}</td>
                    <td>{r.due}</td>
                    <td>{money(r.amount)}</td>
                    <td>{money(r.left)}</td>
                    <td>
                      {!!r.left && (
                        <Button
                          disabled={!!review || reading || p.busy}
                          onClick={() => {
                            select(r.id);
                            setAmount("");
                            setReference("");
                            setMessage("");
                            setDate(today());
                          }}
                        >
                          {r.kind === "customer" ? "Receipt" : "Payment"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <fieldset className="grid gap-2" disabled={!!review || reading || p.busy}>
          <label>
            Posting date{" "}
            <input
              type="date"
              value={date}
              max={today()}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          {id ? (
            <>
              <p>Document {rows.find((r) => r.id === id)?.reference}</p>
              <label>
                Amount in rupees{" "}
                <input value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              <label>
                Transfer reference{" "}
                <input value={reference} onChange={(e) => setReference(e.target.value)} />
              </label>
              <label>
                Account{" "}
                <select
                  value={account}
                  onChange={(e) => setAccount(e.target.value === "Bank" ? "Bank" : "Cash")}
                >
                  <option>Bank</option>
                  <option>Cash</option>
                </select>
              </label>
              <Button variant="outline" onClick={() => select("")}>
                Cancel transfer
              </Button>
            </>
          ) : (
            <label>
              Stock or dues CSV{" "}
              <input
                type="file"
                accept=".csv"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  e.target.value = "";
                  setCsv("");
                  setMessage("");
                  setReading(true);
                  try {
                    if (file.size > 1048576) throw new Error("Maximum 1 MiB.");
                    setCsv(await file.text());
                    setMessage(file.name);
                  } catch (e) {
                    setMessage(String(e));
                  } finally {
                    setReading(false);
                  }
                }}
              />
            </label>
          )}
          <Button disabled={!id && !csv} onClick={preview}>
            Review {id ? "transfer" : "import"}
          </Button>
        </fieldset>
        {message && <p role="status">{message}</p>}
        {plan && review && (
          <>
            <strong>
              {p.books.company.name} / {date}
            </strong>
            {s ? (
              <p>
                {s.row.kind === "customer" ? "Receive from" : "Pay"} {party(s.row.partyId)} via{" "}
                {s.account} {money(s.amount)} / {s.memo}
              </p>
            ) : (
              <>
                <p>
                  {plan.stock.length
                    ? plan.stock.length + " new stock items, no GL posting"
                    : plan.dues.length +
                      " opening documents against Opening equity. No sales, purchases or GST."}
                </p>
                {plan.stock.length ? (
                  <p>
                    Stock at cost{" "}
                    {formatPaise(
                      plan.stock.reduce(
                        (sum, x) => sum + BigInt(x.openingQty) * BigInt(x.openingUnitCost!),
                        0n,
                      ),
                    )}
                  </p>
                ) : (
                  <p>
                    Receivables{" "}
                    {formatPaise(
                      plan.dues.reduce(
                        (sum, d) => (d.kind === "customer" ? sum + BigInt(d.amount) : sum),
                        0n,
                      ),
                    )}{" "}
                    / Payables{" "}
                    {formatPaise(
                      plan.dues.reduce(
                        (sum, d) => (d.kind === "supplier" ? sum + BigInt(d.amount) : sum),
                        0n,
                      ),
                    )}
                  </p>
                )}
                <ol className="max-h-64 overflow-auto">
                  {plan.stock.map((x) => (
                    <li key={x.sku}>
                      {x.sku} / {x.name} / {x.hsn} / {x.openingQty} {x.unit} at{" "}
                      {money(x.openingUnitCost!)} / Rate {money(x.rate)} / GST {x.taxBps / 100}%
                    </li>
                  ))}
                  {plan.dues.map((d) => (
                    <li key={JSON.stringify(d)}>
                      {d.kind === "customer" ? "Receivable" : "Payable"} / {party(d.partyId)} /{" "}
                      {d.reference} / {d.original} due {d.due} / {money(d.amount)}
                    </li>
                  ))}
                </ol>
              </>
            )}
            {review.revision !== p.books.revision && (
              <p role="alert">Books changed. Review again.</p>
            )}
            <div className="ac-row">
              <Button variant="outline" disabled={p.busy} onClick={() => setReview(undefined)}>
                Back
              </Button>
              <Button disabled={p.busy || review.revision !== p.books.revision} onClick={save}>
                Confirm {s ? "transfer" : "import"}
              </Button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
