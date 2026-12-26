import { applyVoucher } from "./vouchers.ts";
import { applyStockItem, validateStockLine } from "./inventory.ts";
import { applyReconciliation } from "./reconciliation.ts";
import * as NodeCrypto from "node:crypto";
import * as NodeSqlite from "node:sqlite";
import {
  defaultTemplate,
  today,
  totals,
  type Books,
  type Company,
  type Command,
  type Details,
  type Invoice,
  type Party,
  type Payment,
  type Posting,
} from "../books.ts";

// oxlint-disable-next-line effecttsgo/extends-native-error -- Local HTTP errors are thrown and caught in the native Node server.
export class Problem extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
function check(condition: unknown, message = "Invalid command.", status = 400): asserts condition {
  if (!condition) throw new Problem(message, status);
}
function record(value: unknown): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value));
}
function field(value: string, max = 200, required = false) {
  check(
    typeof value === "string" && value.length <= max && !value.includes("\0"),
    "Invalid or excessively long text.",
  );
  const result = value.trim();
  check(!required || result, "Fill in all required fields.");
  return result;
}
function date(value: string) {
  check(typeof value === "string", "Invalid date.");
  const time = Date.parse(value);
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(time) &&
      new Date(time).toISOString().slice(0, 10) === value,
    "Invalid date.",
  );
  return value;
}
function details(input: Details) {
  record(input);
  const taxId = field(input.taxId, 15).toUpperCase();
  check(
    !taxId || /^[A-Z0-9]{15}$/.test(taxId),
    "Enter the 15 characters of the GSTIN or leave it blank.",
  );
  return {
    name: field(input.name, 160, true),
    phone: field(input.phone, 50),
    email: field(input.email, 254),
    address: field(input.address, 2000),
    taxId,
  };
}
function profile(
  id: string,
  command: Extract<Command, { type: "createCompany" | "updateCompany" }>,
  template = defaultTemplate,
): Company {
  const prefix = field(command.prefix, 10, true);
  check(/^[a-zA-Z0-9/-]+$/.test(prefix), "Use letters, digits, slashes or hyphens in the prefix.");
  return { id, ...details(command.details), prefix, template };
}

type Collection =
  | "parties"
  | "invoices"
  | "payments"
  | "postings"
  | "vouchers"
  | "stockItems"
  | "reconciliations";
type Entry = Books[Collection][number];
type Request = { companyId: string | null; revision: number; requestId: string; command: Command };
function validate(value: unknown): asserts value is Request {
  record(value);
  record(value.command);
  check(
    value.command.type === "createCompany"
      ? value.companyId === null && value.revision === 0
      : typeof value.companyId === "string" && value.companyId.length > 0,
  );
  check(
    typeof value.revision === "number" &&
      Number.isSafeInteger(value.revision) &&
      value.revision >= 0,
  );
  check(
    typeof value.requestId === "string" && /^[\w.-]{1,128}$/.test(value.requestId),
    "Invalid request ID.",
  );
}

export class Ledger {
  private db: NodeSqlite.DatabaseSync;
  constructor(file: string) {
    this.db = new NodeSqlite.DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS companies(
        id TEXT PRIMARY KEY, profile TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
        sales INTEGER NOT NULL DEFAULT 0, purchases INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS entries(
        company TEXT NOT NULL REFERENCES companies(id), collection TEXT NOT NULL,
        id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(company,collection,id)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS invoice_number ON entries(company,json_extract(data,'$.number'))
        WHERE collection='invoices' AND json_extract(data,'$.number')<>'';
      CREATE TABLE IF NOT EXISTS audit(
        request TEXT PRIMARY KEY, digest TEXT NOT NULL, company TEXT NOT NULL REFERENCES companies(id),
        revision INTEGER NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '', created TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(company,revision)
      ) STRICT;
    `);
    this.transaction(true, () => {
      if (!this.db.prepare("SELECT 1 FROM pragma_table_info('audit') WHERE name='detail'").get())
        this.db.exec("ALTER TABLE audit ADD COLUMN detail TEXT NOT NULL DEFAULT ''");
    });
  }
  close() {
    this.db.close();
  }
  backup(path: string) {
    return NodeSqlite.backup(this.db, path);
  }
  private transaction<T>(write: boolean, fn: () => T) {
    this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }
  read(companyId: string | null) {
    return this.transaction(false, () => this.snapshot(companyId));
  }
  private snapshot(companyId: string | null): Books {
    const companies = this.db
      .prepare("SELECT id,json_extract(profile,'$.name') AS name FROM companies ORDER BY rowid")
      .all() as Books["companies"];
    const books: Books = {
      companies,
      company: null,
      revision: 0,
      parties: [],
      invoices: [],
      payments: [],
      postings: [],
      vouchers: [],
      stockItems: [],
      reconciliations: [],
      audit: [],
    };
    const id = companyId ?? companies[0]?.id;
    if (id === undefined) return books;
    const row = this.db.prepare("SELECT profile,revision FROM companies WHERE id=?").get(id);
    check(row, "Company not found.", 404);
    books.company = JSON.parse(String(row.profile));
    books.revision = Number(row.revision);
    books.audit = this.db
      .prepare(
        "SELECT revision, action, target, detail, strftime('%Y-%m-%dT%H:%M:%SZ',created) AS created FROM audit WHERE company=? ORDER BY revision",
      )
      .all(id) as unknown as Books["audit"];
    for (const entry of this.db
      .prepare("SELECT collection,data FROM entries WHERE company=? ORDER BY rowid")
      .iterate(id)) {
      if (entry.collection === "logos") {
        const { key, src } = JSON.parse(String(entry.data)) as { key: string; src: string };
        (books.logos ??= {})[key] = src;
      } else books[entry.collection as Collection].push(JSON.parse(String(entry.data)));
    }
    return books;
  }
  execute(value: unknown): Books {
    validate(value);
    const { companyId, command, revision, requestId } = value;
    const digest = NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
    return this.transaction(true, () => {
      const prior = this.db
        .prepare("SELECT company,digest FROM audit WHERE request=?")
        .get(requestId);
      if (prior) {
        check(prior.digest === digest, "Request ID already used.", 409);
        return this.snapshot(String(prior.company));
      }
      const id = companyId ?? NodeCrypto.randomUUID();
      let target = id;
      let detail = "";
      if (command.type === "createCompany" || command.type === "updateCompany") {
        const name = details(command.details).name;
        check(
          !this.db
            .prepare(
              "SELECT 1 FROM companies WHERE id != ? AND json_extract(profile, '$.name') = ? COLLATE NOCASE",
            )
            .get(id, name),
          "That company name is already in use. Choose a distinct name.",
        );
      }
      if (command.type === "createCompany") {
        this.db
          .prepare("INSERT INTO companies(id,profile) VALUES(?,?)")
          .run(id, JSON.stringify(profile(id, command)));
      } else {
        const row = this.db.prepare("SELECT profile,revision FROM companies WHERE id=?").get(id);
        check(row, "Company not found.", 404);
        check(row.revision === revision, "Books changed. Refresh and try again.", 409);
        const company: Company = JSON.parse(String(row.profile));
        target = this.apply(company, command);
        if (command.type === "setPeriodLock")
          detail =
            (company.lockedThrough || "Unlocked") +
            " → " +
            (command.through || "Unlocked") +
            " · " +
            command.reason.trim();
        if (command.type === "importParties") detail = command.parties.length + " contacts";
        if (command.type === "reconcileBank" || command.type === "unreconcileBank")
          detail =
            command.type === "reconcileBank" ? "Matched bank statement" : "Removed bank match";
      }
      this.db.prepare("UPDATE companies SET revision=revision+1 WHERE id=?").run(id);
      this.db
        .prepare(
          "INSERT INTO audit(request,digest,company,revision,action,target,detail) VALUES(?,?,?,?,?,?,?)",
        )
        .run(requestId, digest, id, revision + 1, command.type, target, detail);
      return this.snapshot(id);
    });
  }
  private put(company: string, collection: Collection, entry: Entry) {
    if ("company" in entry && entry.company.template.logo?.startsWith("data:")) {
      const src = entry.company.template.logo;
      const key = "logo-" + NodeCrypto.createHash("sha256").update(src).digest("hex");
      this.db
        .prepare("INSERT OR IGNORE INTO entries(company,collection,id,data) VALUES(?,'logos',?,?)")
        .run(company, key, JSON.stringify({ key, src }));
      entry = {
        ...entry,
        company: { ...entry.company, template: { ...entry.company.template, logo: key } },
      };
    }
    this.db
      .prepare(`INSERT INTO entries(company,collection,id,data) VALUES(?,?,?,?)
      ON CONFLICT(company,collection,id) DO UPDATE SET data=excluded.data`)
      .run(company, collection, entry.id, JSON.stringify(entry));
    return entry.id;
  }
  private apply(company: Company, c: Exclude<Command, { type: "createCompany" }>): string {
    const id = company.id;
    const saveProfile = (updated: Company) => {
      this.db.prepare("UPDATE companies SET profile=? WHERE id=?").run(JSON.stringify(updated), id);
      return id;
    };
    const lookup = (collection: "invoices" | "parties", key: string) => {
      check(typeof key === "string");
      const row = this.db
        .prepare("SELECT data FROM entries WHERE company=? AND collection=? AND id=?")
        .get(id, collection, key);
      check(row, collection === "invoices" ? "Document not found." : "Contact not found.", 404);
      return JSON.parse(String(row.data)) as Invoice | Party;
    };
    const find = (key: string) => lookup("invoices", key) as Invoice;
    const writable = (when: string) => {
      check(
        !company.lockedThrough || when > company.lockedThrough,
        "Books are locked through " +
          company.lockedThrough +
          ". Review the period in Audit & locks.",
      );
    };
    switch (c.type) {
      case "setPeriodLock": {
        check(
          c.through === "" || date(c.through) <= today(),
          "Choose today or an earlier lock date.",
        );
        field(c.reason, 300, true);
        check(c.through !== (company.lockedThrough || ""), "The lock has not changed.");
        return saveProfile({ ...company, lockedThrough: c.through });
      }
      case "importParties": {
        check(
          Array.isArray(c.parties) && c.parties.length > 0 && c.parties.length <= 500,
          "Import between 1 and 500 contacts.",
        );
        const existing = this.snapshot(id).parties;
        const names = new Set(existing.map((p) => p.name.toLowerCase()));
        const gst = new Set(existing.map((p) => p.taxId).filter(Boolean));
        for (const party of c.parties) {
          const data = details(party);
          check(
            !names.has(data.name.toLowerCase()) && (!data.taxId || !gst.has(data.taxId)),
            "Duplicate contact name or GSTIN. No contacts were imported.",
          );
          names.add(data.name.toLowerCase());
          if (data.taxId) gst.add(data.taxId);
          this.apply(company, { type: "saveParty", party });
        }
        return id;
      }
      case "postVoucher":
      case "reverseVoucher": {
        const { voucher, postings } = applyVoucher(this.snapshot(id), c);
        writable(voucher.date);
        for (const line of postings) this.put(id, "postings", line);
        return this.put(id, "vouchers", voucher);
      }
      case "saveStockItem":
        return this.put(id, "stockItems", applyStockItem(this.snapshot(id), c));
      case "reconcileBank":
      case "unreconcileBank": {
        const { upsert, remove } = applyReconciliation(this.snapshot(id), c);
        for (const match of upsert) this.put(id, "reconciliations", match);
        for (const key of remove)
          this.db
            .prepare(
              "DELETE FROM entries WHERE company=? AND collection='reconciliations' AND id=?",
            )
            .run(id, key);
        return upsert[0]?.id ?? remove[0] ?? id;
      }
      case "updateCompany":
        return saveProfile({ ...company, ...profile(id, c, company.template) });
      case "saveTemplate": {
        const t = c.template;
        record(t);
        check(
          ["modern", "classic", "minimal"].includes(t.layout) &&
            typeof t.accent === "string" &&
            /^#[\da-fA-F]{6}$/.test(t.accent) &&
            typeof t.showTax === "boolean",
          "Invalid template.",
        );
        const logo = field(t.logo === undefined ? "" : t.logo, 100000);
        if (logo) {
          const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo);
          check(match && match[2], "Choose a PNG or JPEG logo.");
          const bytes = Buffer.from(match[2], "base64");
          const magic = Buffer.from(match[1] === "png" ? "89504e470d0a1a0a" : "ffd8ff", "hex");
          check(
            bytes.toString("base64") === match[2] && bytes.subarray(0, magic.length).equals(magic),
            "Invalid logo data.",
          );
        }
        const upiId = field(t.upiId === undefined ? "" : t.upiId, 150);
        check(!upiId || /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(upiId), "Invalid UPI ID.");
        return saveProfile({
          ...company,
          template: {
            logo,
            upiId,
            bankDetails: field(t.bankDetails === undefined ? "" : t.bankDetails, 2000),
            extra: field(t.extra === undefined ? "" : t.extra, 2000),
            layout: t.layout,
            accent: t.accent,
            title: field(t.title, 120, true),
            footer: field(t.footer, 2000),
            terms: field(t.terms, 4000),
            showTax: t.showTax,
          },
        });
      }
      case "saveParty": {
        const data = details(c.party);
        if (c.id !== undefined) lookup("parties", c.id);
        check(["customer", "supplier", "both"].includes(c.party.role), "Invalid contact role.");
        return this.put(id, "parties", {
          ...data,
          id: c.id ?? NodeCrypto.randomUUID(),
          role: c.party.role,
        });
      }
      case "deleteDraft": {
        check(find(c.id).status === "draft", "Only drafts can be deleted.");
        this.db
          .prepare("DELETE FROM entries WHERE company=? AND collection='invoices' AND id=?")
          .run(id, c.id);
        return c.id;
      }
      case "saveInvoice": {
        const input = c.invoice;
        record(input);
        const { kind, partyId } = input;
        check(
          input.taxMode === undefined || ["local", "interstate", "none"].includes(input.taxMode),
          "Invalid tax mode.",
        );
        check((kind === "sale" || kind === "purchase") && typeof c.issue === "boolean");
        if (c.id !== undefined) {
          const prev = find(c.id);
          check(
            prev.status === "draft" && prev.kind === kind,
            "Only drafts of the same kind can be edited.",
          );
        }
        const party = lookup("parties", partyId) as Party;
        check(
          party &&
            (party.role === "both" || party.role === (kind === "sale" ? "customer" : "supplier")),
          "Choose a matching contact.",
        );
        check(date(input.dueDate) >= date(input.date), "Due date precedes document date.");
        check(
          Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 500,
          "Add between 1 and 500 items.",
        );
        let snapshot: Books | undefined;
        const items = input.items.map((item) => {
          record(item);
          if (item.itemId !== undefined) validateStockLine((snapshot ??= this.snapshot(id)), item);
          check(
            input.taxMode !== "none" || item.taxBps === 0,
            "Remove tax from non-taxable documents.",
          );
          return {
            ...(item.itemId !== undefined ? { itemId: item.itemId } : {}),
            hsn: field(item.hsn === undefined ? "" : item.hsn, 64),
            unit: field(item.unit === undefined ? "" : item.unit, 50),
            description: field(item.description, 1000, true),
            quantity: item.quantity,
            rate: item.rate,
            taxBps: item.taxBps,
          };
        });
        let amounts;
        try {
          amounts = totals(items);
        } catch (error) {
          throw new Problem(error instanceof Error ? error.message : "Invalid amount.");
        }
        check(!c.issue || amounts.total > 0, "Document total must be positive.");
        const invoice: Invoice = {
          ...(input.taxMode === undefined ? {} : { taxMode: input.taxMode }),
          placeOfSupply: field(input.placeOfSupply === undefined ? "" : input.placeOfSupply),
          shipTo: field(input.shipTo === undefined ? "" : input.shipTo, 2000),
          id: c.id ?? NodeCrypto.randomUUID(),
          kind,
          partyId,
          party,
          company,
          items,
          ...amounts,
          paid: 0,
          date: input.date,
          dueDate: input.dueDate,
          reference: field(input.reference),
          notes: field(input.notes, 5000),
          status: c.issue ? "issued" : "draft",
          number: "",
        };
        if (c.issue) {
          writable(invoice.date);
          if (kind === "purchase" && invoice.reference) {
            const year =
              Number(invoice.date.slice(0, 4)) - (invoice.date.slice(5, 7) < "04" ? 1 : 0);
            check(
              !this.db
                .prepare(`SELECT 1 FROM entries WHERE company=? AND collection='invoices'
              AND json_extract(data,'$.kind')='purchase' AND json_extract(data,'$.status')='issued'
              AND json_extract(data,'$.partyId')=? AND json_extract(data,'$.reference')=? COLLATE NOCASE
              AND json_extract(data,'$.date')>=? AND json_extract(data,'$.date')<? LIMIT 1`)
                .get(id, partyId, invoice.reference, year + "-04-01", year + 1 + "-04-01"),
              "This supplier already has a bill with that reference in this financial year.",
            );
          }
          const counter = kind === "sale" ? "sales" : "purchases";
          const row = this.db
            .prepare(
              `UPDATE companies SET ${counter}=${counter}+1 WHERE id=? RETURNING ${counter} AS n`,
            )
            .get(id);
          invoice.number = [
            company.prefix,
            ...(kind === "purchase" ? ["PUR"] : []),
            String(row?.n).padStart(5, "0"),
          ].join("-");
          check(
            !this.db
              .prepare(
                "SELECT 1 FROM entries WHERE company=? AND collection='invoices' AND json_extract(data,'$.number')<>'' AND json_extract(data,'$.number')=?",
              )
              .get(id, invoice.number),
            "Document number already in use. Change the prefix.",
          );
          check(
            kind !== "sale" || invoice.number.length <= 16,
            "Shorten the invoice prefix to keep the number within 16 characters.",
          );
          this.post(invoice, invoice.date, invoice.number);
        }
        return this.put(id, "invoices", invoice);
      }
      case "voidInvoice": {
        const invoice = find(c.id);
        check(
          invoice.status === "issued" && invoice.paid === 0,
          "Only unpaid issued documents can be voided.",
        );
        writable(invoice.date);
        this.post(invoice, invoice.date, "Void " + invoice.number, undefined, true);
        return this.put(id, "invoices", { ...invoice, status: "void" });
      }
      case "reversePayment": {
        check(typeof c.id === "string");
        const row = this.db
          .prepare("SELECT data FROM entries WHERE company=? AND collection='payments' AND id=?")
          .get(id, c.id);
        check(row, "Payment not found.", 404);
        const payment: Payment = JSON.parse(String(row.data));
        const invoice = find(payment.invoiceId);
        check(
          !payment.reversed && invoice.status === "issued" && invoice.paid >= payment.amount,
          "This payment cannot be reversed.",
        );
        writable(payment.date);
        this.post(
          invoice,
          payment.date,
          (invoice.kind === "sale" ? "Reverse receipt " : "Reverse payment ") + invoice.number,
          payment,
          true,
        );
        this.put(id, "invoices", { ...invoice, paid: invoice.paid - payment.amount });
        return this.put(id, "payments", { ...payment, reversed: true });
      }
      case "pay": {
        const p = c.payment;
        record(p);
        const invoice = find(p.invoiceId);
        check(invoice.status === "issued", "Choose an issued document.");
        check(date(p.date) >= invoice.date, "Payment precedes document date.");
        writable(p.date);
        check(p.date <= today(), "A completed payment cannot be in the future.");
        check(p.method === "cash" || p.method === "bank", "Invalid payment method.");
        check(
          Number.isSafeInteger(p.amount) &&
            p.amount > 0 &&
            p.amount <= invoice.total - invoice.paid,
          "Enter a positive amount within the outstanding balance.",
        );
        const payment: Payment = {
          id: NodeCrypto.randomUUID(),
          invoiceId: invoice.id,
          partyId: invoice.partyId,
          date: p.date,
          method: p.method,
          amount: p.amount,
          reference: field(p.reference),
        };
        this.post(
          invoice,
          p.date,
          (invoice.kind === "sale" ? "Receipt " : "Payment ") + invoice.number,
          payment,
        );
        this.put(id, "invoices", { ...invoice, paid: invoice.paid + p.amount });
        return this.put(id, "payments", payment);
      }
      default:
        throw new Problem("Unknown command.");
    }
  }
  private post(invoice: Invoice, date: string, memo: string, payment?: Payment, reverse = false) {
    const groupId = payment && !reverse ? payment.id : NodeCrypto.randomUUID();
    const sale = invoice.kind === "sale";
    const line = (account: Posting["account"], amount: number) => {
      if (!amount) return;
      const signed = reverse ? -amount : amount;
      this.put(invoice.company.id, "postings", {
        id: NodeCrypto.randomUUID(),
        groupId,
        invoiceId: invoice.id,
        partyId: invoice.partyId,
        date,
        memo,
        account,
        debit: Math.max(signed, 0),
        credit: Math.max(-signed, 0),
      });
    };
    if (payment) {
      line(payment.method === "cash" ? "Cash" : "Bank", sale ? payment.amount : -payment.amount);
      line(sale ? "Receivables" : "Payables", sale ? -payment.amount : payment.amount);
    } else {
      line(sale ? "Receivables" : "Payables", sale ? invoice.total : -invoice.total);
      line(sale ? "Sales" : "Purchases", sale ? -invoice.subtotal : invoice.subtotal);
      line(sale ? "Output tax" : "Input tax", sale ? -invoice.tax : invoice.tax);
    }
  }
}
