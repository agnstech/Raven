import { today, type Books, type Posting } from "./books.ts";
import { parseCsvTable } from "./contactImport.ts";
import { isHsnCode, type StockItem } from "./inventory.ts";

export type MigrationCommand = { type: "importMigration"; date: string } & (
  | { action: "import"; csv: string }
  | { action: "settle"; id: string; amount: string; account: "Cash" | "Bank"; reference: string }
);
export const stockHeader = "SKU,Name,Unit,HSN,Quantity,UnitCost,Rate,GST";
export const duesHeader = "Kind,Party,Reference,Date,DueDate,Outstanding";
type Due = {
  kind: "customer" | "supplier";
  partyId: string;
  reference: string;
  original: string;
  due: string;
  amount: number;
};
type MigrationPosting = Posting & { openingDue?: Due; settlesOpening?: string };
type Source = Pick<Books, "stockItems" | "invoices" | "parties" | "postings">;
export function openingRegister(postings: MigrationPosting[]) {
  const paid = new Map<string, number>();
  for (const p of postings)
    if (p.settlesOpening)
      paid.set(p.settlesOpening, (paid.get(p.settlesOpening) ?? 0) + p.debit + p.credit);
  return postings.flatMap((p) =>
    p.openingDue
      ? [
          {
            ...p.openingDue,
            id: p.id,
            date: p.date,
            left: p.openingDue.amount - (paid.get(p.id) ?? 0),
          },
        ]
      : [],
  );
}
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function paise(s: string) {
  requireValue(
    typeof s === "string" && /^\d{1,13}(?:\.\d{1,2})?$/.test(s),
    "Use unsigned rupees with up to two decimals.",
  );
  const [a, b = ""] = s.split(".");
  return Number(a) * 100 + Number(b.padEnd(2, "0"));
}
function valid(s: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
function key(s: string) {
  return s.trim().normalize("NFKC").toUpperCase();
}
export function planMigration(books: Source, c: MigrationCommand) {
  const stock: Omit<StockItem, "id">[] = [];
  const dues: Due[] = [];
  const register = openingRegister(books.postings);
  requireValue(valid(c.date) && c.date <= today(), "Choose a valid posting date.");
  if (c.action === "settle") {
    const row = register.find((r) => r.id === c.id);
    requireValue(row && c.date >= row.date, "Choose an opening due and a date on or after import.");
    requireValue(c.account === "Cash" || c.account === "Bank", "Choose Cash or Bank.");
    requireValue(
      typeof c.reference === "string" &&
        !!c.reference.trim() &&
        c.reference.length <= 100 &&
        !/[\x00-\x1f]/.test(c.reference),
      "Enter a payment reference.",
    );
    const amount = paise(c.amount);
    requireValue(amount > 0 && amount <= row.left, "Check the amount outstanding.");
    const memo = "Opening settlement " + row.reference + " / " + c.reference.trim();
    requireValue(
      !books.postings.some(
        (p: MigrationPosting) => p.settlesOpening === row.id && key(p.memo) === key(memo),
      ),
      "Payment reference already used.",
    );
    return { stock, dues, settlement: { row, amount, memo, account: c.account } };
  }
  requireValue(
    c.action === "import" &&
      typeof c.csv === "string" &&
      new TextEncoder().encode(c.csv).length <= 1048576 &&
      !/[\x00\uFFFD]/.test(c.csv),
    "Choose a UTF-8 CSV up to 1 MiB.",
  );
  const { headers, rows } = parseCsvTable(c.csv, 500, 8);
  const inventory = headers.length === 8 && headers.join(",") === stockHeader;
  requireValue(
    rows.length && (inventory || (headers.length === 6 && headers.join(",") === duesHeader)),
    "Use the exact stock or dues template headers and 1 to 500 rows.",
  );
  const skus = new Set(books.stockItems.map((i) => key(i.sku)));
  for (const { line, cells } of rows) {
    try {
      requireValue(!cells.some((v) => /[\x00-\x1f]/.test(v)), "Remove control characters.");
      if (inventory) {
        const [sku, name, unit, hsn, qty, cost, price, gst] = cells as [
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          string,
        ];
        requireValue(
          sku &&
            sku.length <= 64 &&
            name &&
            name.length <= 160 &&
            unit &&
            unit.length <= 50 &&
            (!hsn || isHsnCode(hsn)),
          "Check SKU, name, unit and HSN.",
        );
        requireValue(!skus.has(key(sku)), "Duplicate SKU.");
        skus.add(key(sku));
        const taxBps = paise(gst),
          openingQty = Number(qty),
          openingUnitCost = paise(cost);
        requireValue(
          /^\d+$/.test(qty) &&
            Number.isSafeInteger(openingQty) &&
            Number.isSafeInteger(openingQty * openingUnitCost) &&
            taxBps <= 10000,
          "Check whole quantity, value and GST percentage.",
        );
        stock.push({
          sku,
          name,
          unit,
          hsn,
          openingQty,
          openingUnitCost,
          rate: paise(price),
          taxBps,
          reorderLevel: 0,
        });
      } else {
        const [kind, name, reference, original, due, outstanding] = cells as [
          string,
          string,
          string,
          string,
          string,
          string,
        ];
        requireValue(
          kind === "customer" || kind === "supplier",
          "Kind must be customer or supplier.",
        );
        const matches = books.parties.filter((p) => key(p.name) === key(name));
        const party = matches[0];
        requireValue(
          matches.length === 1 && party && (party.role === kind || party.role === "both"),
          "Match one existing contact with the correct role.",
        );
        requireValue(
          reference &&
            reference.length <= 100 &&
            valid(original) &&
            valid(due) &&
            original < c.date &&
            due >= original,
          "Check reference and ISO dates. Document must predate opening.",
        );
        const amount = paise(outstanding);
        requireValue(amount > 0, "Enter the unpaid amount.");
        const partyId = party.id;
        requireValue(
          ![...register, ...dues].some(
            (d) => d.partyId === partyId && d.kind === kind && key(d.reference) === key(reference),
          ) &&
            !books.invoices.some(
              (i) =>
                i.status !== "void" &&
                i.partyId === partyId &&
                i.kind === (kind === "customer" ? "sale" : "purchase") &&
                [i.number, i.reference].some((v) => key(v) === key(reference)),
            ),
          "Duplicate document reference.",
        );
        dues.push({ kind, partyId, reference, original, due, amount });
      }
    } catch (e) {
      throw new Error("Line " + line + ": " + (e instanceof Error ? e.message : "Invalid row"), {
        cause: e,
      });
    }
  }
  return { stock, dues, settlement: undefined };
}

export function migrationLines(
  plan: ReturnType<typeof planMigration>,
  date: string,
  uuid: () => string,
) {
  const lines: MigrationPosting[] = [];
  function pair(d: Due, amount: number, memo: string, offset: string, settlesOpening?: string) {
    const groupId = uuid();
    const debit = (d.kind === "customer") !== !!settlesOpening;
    const base = { groupId, invoiceId: "", partyId: d.partyId, date, memo };
    lines.push(
      {
        ...base,
        id: uuid(),
        account: d.kind === "customer" ? "Receivables" : "Payables",
        debit: debit ? amount : 0,
        credit: debit ? 0 : amount,
        ...(settlesOpening ? { settlesOpening } : { openingDue: d }),
      },
      {
        ...base,
        id: uuid(),
        partyId: "",
        account: offset,
        debit: debit ? 0 : amount,
        credit: debit ? amount : 0,
      },
    );
  }
  for (const d of plan.dues) pair(d, d.amount, "Opening due " + d.reference, "Opening equity");
  const s = plan.settlement;
  if (s) pair(s.row, s.amount, s.memo, s.account, s.row.id);
  return lines;
}
