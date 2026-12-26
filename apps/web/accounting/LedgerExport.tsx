import { Download } from "lucide-react";
import { formatPaise as money } from "./financialStatements";
type Cell = string | number | bigint;
export function LedgerExport({ name, rows }: { name: string; rows: Cell[][] | (() => Cell[][]) }) {
  function download() {
    const data = (typeof rows === "function" ? rows() : rows)
      .map((row) =>
        row
          .map((value) => {
            const s =
              typeof value !== "string"
                ? money(value, "csv")
                : /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(value)
                  ? "'" + value
                  : value;
            return '"' + s.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n");
    const a = document.createElement("a");
    const url = URL.createObjectURL(new Blob(["\ufeff", data], { type: "text/csv;charset=utf-8" }));
    a.href = url;
    a.download = name + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <button
      className="ac-btn"
      onClick={download}
      disabled={typeof rows !== "function" && rows.length < 2}
    >
      <Download size={15} />
      Export CSV
    </button>
  );
}
