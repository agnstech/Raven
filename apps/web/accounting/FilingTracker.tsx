import { useState, useEffect } from "react";
import { ChevronRight } from "lucide-react";
import { ControlSelect } from "./ControlSelect";
import { Button } from "~/components/ui/button";
import { today } from "./books.ts";
import {
  deadline,
  forms,
  readHistory,
  statuses,
  validPeriod,
  type Filing,
} from "./gstDashboard.ts";

function read(key: string) {
  try {
    return readHistory(localStorage.getItem(key));
  } catch {
    return null;
  }
}
export function FilingTracker({ storage, month }: { storage: string; month: string }) {
  const [history, setHistory] = useState(() => read(storage));
  const [period, setPeriod] = useState(month || today().slice(0, 7));
  const [error, setError] = useState("");
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === storage || event.key === null) setHistory(read(storage));
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storage]);
  if (!history)
    return (
      <p role="alert">
        Local filing history unavailable. Check browser storage. Existing data was left unchanged.
      </p>
    );
  function save(entry: Filing) {
    try {
      const latest = readHistory(localStorage.getItem(storage));
      const next = [entry, ...latest];
      const raw = JSON.stringify(next);
      readHistory(raw);
      localStorage.setItem(storage, raw);
      setHistory(next);
      setError("");
    } catch {
      setError("Could not save this entry. Check the date and available browser storage.");
    }
  }
  return (
    <details className="gst-preflight rv-filing">
      <summary>
        <ChevronRight size={15} />
        <strong>Filing tracker</strong>
        <span>{validPeriod(period) ? period : "Choose period"}</span>
        {forms.map((form) => {
          const last = history.find((entry) => entry.period === period && entry.form === form);
          return (
            <span className="rv-filing-status" key={form}>
              <b>{form}</b>
              {last ? last.status + " · " + deadline(last, today()) : "No update"}
            </span>
          );
        })}
      </summary>
      <header className="ac-row">
        <h2>Manual filing updates</h2>
        <label>
          Tax period{" "}
          <input
            aria-label="Filing tax period"
            list="gst-periods"
            value={period}
            placeholder="YYYY-MM or YYYY-Q1"
            onChange={(e) => setPeriod(e.target.value)}
          />
        </label>
        <datalist id="gst-periods">
          {[...new Set([month, ...history.map((item) => item.period)])].map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
      </header>
      <p>
        Manual records for this company and user in this browser only. No portal verification or
        backup. Enter verified due dates. Use YYYY-MM or calendar quarters YYYY-Q1 to YYYY-Q4.
      </p>
      {validPeriod(period) ? (
        forms.map((form) => {
          const last = history.find((item) => item.form === form && item.period === period);
          return (
            <form
              className="ac-row gst-track"
              key={period + form + (last?.recorded ?? "")}
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                save({
                  form,
                  period,
                  status: fields.get("status") as Filing["status"],
                  due: String(fields.get("due") ?? ""),
                  recorded: new Date().toISOString(),
                });
              }}
            >
              <strong>{form}</strong>
              <small>
                {last?.status ?? "Unknown"} · {deadline(last, today())}
              </small>
              <ControlSelect
                aria-label={form + " manual status"}
                name="status"
                defaultValue={last?.status ?? "Unknown"}
              >
                {statuses.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </ControlSelect>
              <label>
                Due{" "}
                <input
                  aria-label={form + " due date"}
                  name="due"
                  type="date"
                  defaultValue={last?.due ?? ""}
                />
              </label>
              <Button size="sm" variant="outline" type="submit">
                Record update
              </Button>
            </form>
          );
        })
      ) : (
        <p>Enter a valid tax period to record updates.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>All updates ({history.length})</summary>
        {history.map((item) => (
          <div key={item.form + item.period + item.recorded} className="ac-row gst-track">
            <button onClick={() => setPeriod(item.period)}>
              {item.period} · {item.form}
            </button>
            <span>{item.status}</span>
            <span>Due {item.due || "unset"}</span>
            <small>Recorded {new Date(item.recorded).toLocaleString("en-IN")}</small>
          </div>
        ))}
      </details>
    </details>
  );
}
