import type { Transport } from "../ewayTransport.ts";
import { nextMonthlyDate, recurringDueDate } from "../recurring.ts";
import { validateAddresses, validateMovementDistance } from "../ewayAddress.ts";
import { inspectGstin } from "../gstin.ts";
import { indiaDate, type PortalRecord } from "../portal.ts";
import { yearEnd } from "../yearEnd.ts";
import { monthEnd, monthReview } from "../monthClose.ts";
import { advanceChange } from "./advances.ts";
import { applyVoucher } from "./vouchers.ts";
import { booksJson } from "./booksJson.ts";
import { openBooksDatabase, type BooksDatabase } from "./booksDatabase.ts";
import type { Changes, Collection, Edit, Entry } from "../changes.ts";
import { canSave, type Member } from "../members.ts";
import { accountGroups, systemAccounts, type CustomAccount } from "../vouchers.ts";
import type { VoucherResult } from "../voucherResult.ts";
import { fulfillmentLines } from "./fulfillment.ts";
import { applyPurchaseOrder } from "./purchaseOrders.ts";
import { validateAllocation } from "../allocation.ts";
import { matchedPostingIds } from "../reconciliation.ts";
import { migrationLines, planMigration } from "../migration.ts";
import { saveWarehouse, transferStock, applyStockItem, validateStockLine } from "./inventory.ts";
import { applyReconciliation } from "./reconciliation.ts";
import { issueNote, reverseNote } from "./notes.ts";
import { earliestNoteDate, type Note } from "../notes.ts";
import { paymentDueDate, quotationStatus, type Quotation } from "../quotations.ts";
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
  type DocumentInput,
  type Invoice,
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
function optionalText(value: unknown, limit: number) {
  if (value === undefined) return;
  if (typeof value !== "string" || value.length > limit || /\p{Cc}/u.test(value))
    throw new Problem("Check the transport details.");
  return value.trim() || undefined;
}

export function shipmentTransport(data: unknown, invoiceDate: string, today: string): Transport {
  record(data);
  const { distance } = data;
  if (
    typeof distance !== "number" ||
    !Number.isInteger(distance) ||
    distance < 0 ||
    distance > 4000
  )
    throw new Problem("Check the transport distance.");
  const { mode = "1", vehicleType = "R" } = data;
  if (mode !== "1" && mode !== "2" && mode !== "3" && mode !== "4")
    throw new Problem("Choose road, rail, air or ship.");
  const vehicle = optionalText(data.vehicle, 32)?.toUpperCase().replace(/[ -]/g, "");
  if (vehicleType !== "R" && vehicleType !== "O")
    throw new Problem("Choose regular or over-dimensional transport.");
  if (mode === "1") {
    if (!vehicle || !/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{6,15}$/.test(vehicle))
      throw new Problem("Enter a valid road vehicle number.");
  } else if (vehicle || data.vehicleType !== undefined) {
    throw new Problem("Vehicle details apply only to road transport.");
  }
  const transporterId = optionalText(data.transporterId, 15)?.toUpperCase();
  if (transporterId && inspectGstin(transporterId).kind !== "standard")
    throw new Problem("Enter a valid transporter GSTIN.");
  const transporterName = optionalText(data.transporterName, 100);
  if (transporterName && (transporterName.length < 3 || transporterName.includes('"')))
    throw new Problem("Enter a transporter name of 3 to 100 characters without double quotes.");
  const documentNo = optionalText(data.documentNo, 15);
  const documentDate = optionalText(data.documentDate, 10);
  if ((mode !== "1" || documentNo || documentDate) && (!documentNo || !documentDate))
    throw new Problem("Enter both the transport document number and date.");
  if (documentNo && !/^[A-Za-z0-9/-]+$/.test(documentNo))
    throw new Problem("Use letters, digits, slashes or hyphens in the transport document number.");
  if (
    documentDate &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(documentDate) ||
      documentDate < invoiceDate ||
      documentDate > today ||
      !Number.isFinite(Date.parse(documentDate)) ||
      new Date(documentDate).toISOString().slice(0, 10) !== documentDate)
  )
    throw new Problem("Enter a transport document date from the invoice date through today.");
  return {
    mode,
    distance,
    ...(mode === "1" && vehicle && ({ vehicle, vehicleType } as const)),
    ...(transporterId && { transporterId }),
    ...(transporterName && { transporterName }),
    ...(documentNo && documentDate && { documentNo, documentDate }),
  } as const;
}

export function shipmentAddresses(
  value: unknown,
  invoice: Pick<Invoice, "shipTo" | "party">,
  distance?: number,
) {
  record(value);
  try {
    const addresses = validateAddresses(value, invoice.shipTo, invoice.party.address);
    if (distance !== undefined) validateMovementDistance(addresses, distance);
    return addresses;
  } catch (error) {
    throw new Problem(error instanceof Error ? error.message : "Check the shipment addresses.");
  }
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
function details(input: Details, previousTaxId?: string, owner: "contact" | "company" = "contact") {
  record(input);
  check(typeof input.taxId === "string", "Enter a GSTIN.");
  // Only an existing record can keep a legacy ID, including an empty one.
  const entered = input.taxId.trim();
  const unchanged =
    previousTaxId !== undefined && entered.toUpperCase() === previousTaxId.trim().toUpperCase();
  if (!unchanged) {
    const result = inspectGstin(entered);
    check(result.kind !== "invalid", "GSTIN: " + result.message);
    if (owner === "company") {
      check(
        result.kind === "standard",
        "Raven requires a regular PAN-based GSTIN for this company.",
      );
    }
  }
  return {
    name: field(input.name, 160, true),
    phone: field(input.phone, 50),
    email: field(input.email, 254),
    address: field(input.address, 2000),
    taxId: unchanged ? previousTaxId : entered.toUpperCase(),
  };
}
function profile(
  id: string,
  command: Extract<Command, { type: "createCompany" | "updateCompany" }>,
  template = defaultTemplate,
  previousTaxId?: string,
): Company {
  const prefix = field(command.prefix, 10, true);
  check(/^[a-zA-Z0-9/-]+$/.test(prefix), "Use letters, digits, slashes or hyphens in the prefix.");
  return { id, ...details(command.details, previousTaxId, "company"), prefix, template };
}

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

// Read the current SQLite image including committed WAL pages without a plaintext export file.
export function serializeBooks(db: BooksDatabase): Uint8Array {
  if (!("serialize" in db) || typeof db.serialize !== "function")
    throw new Problem("Encrypted backups require Node.js 24.22 or newer.", 503);
  return db.serialize();
}

export class Ledger {
  private db: BooksDatabase;
  private pending: { edits: Edit[]; logos?: Record<string, string>; profile?: Company } | undefined;
  constructor(file: string, passphrase?: string) {
    this.db = openBooksDatabase(file, passphrase);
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
      CREATE INDEX IF NOT EXISTS portal_invoice ON entries(company,json_extract(data,'$.invoiceId')) WHERE collection='portalRecords';
      CREATE INDEX IF NOT EXISTS portal_number ON entries(company,json_extract(data,'$.number')) WHERE collection='portalRecords';
      CREATE INDEX IF NOT EXISTS advance_party ON entries(company,json_extract(data,'$.partyId')) WHERE collection='advances';
      CREATE INDEX IF NOT EXISTS entry_pages ON entries(company,collection);
      CREATE INDEX IF NOT EXISTS bank_movements ON entries(company,json_extract(data,'$.groupId'))
        WHERE collection='postings' AND json_extract(data,'$.account')='Bank';
      CREATE INDEX IF NOT EXISTS supplier_bills ON entries(company,json_extract(data,'$.partyId'),json_extract(data,'$.reference') COLLATE NOCASE,json_extract(data,'$.date'))
        WHERE collection='invoices' AND json_extract(data,'$.kind')='purchase' AND json_extract(data,'$.status')='issued';
      CREATE UNIQUE INDEX IF NOT EXISTS invoice_fiscal_sequence ON entries(
        company,json_extract(data,'$.kind'),json_extract(data,'$.fiscalStart'),json_extract(data,'$.fiscalSequence'))
        WHERE collection='invoices' AND json_extract(data,'$.fiscalStart') IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS invoice_number ON entries(company,json_extract(data,'$.number'))
        WHERE collection='invoices' AND json_extract(data,'$.number')<>'';
      CREATE UNIQUE INDEX IF NOT EXISTS note_number ON entries(company,json_extract(data,'$.number'))
        WHERE collection='notes';
      CREATE UNIQUE INDEX IF NOT EXISTS quotation_number ON entries(company,json_extract(data,'$.number'))
        WHERE collection='quotations';
      CREATE UNIQUE INDEX IF NOT EXISTS quotation_invoice ON entries(company,json_extract(data,'$.quotationId'))
        WHERE collection='invoices' AND json_extract(data,'$.quotationId') IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS order_number ON entries(company,json_extract(data,'$.number'))
        WHERE collection='orders';
      CREATE UNIQUE INDEX IF NOT EXISTS order_bill ON entries(company,json_extract(data,'$.purchaseOrderId'))
        WHERE collection='invoices' AND json_extract(data,'$.purchaseOrderId') IS NOT NULL;
      CREATE TABLE IF NOT EXISTS audit(
        request TEXT PRIMARY KEY, digest TEXT NOT NULL, company TEXT NOT NULL REFERENCES companies(id),
        revision INTEGER NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '', created TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(company,revision)
      ) STRICT;
    `);
    this.transaction(true, () => {
      if (
        !this.db.prepare("SELECT 1 FROM pragma_table_info('companies') WHERE name='quotes'").get()
      )
        this.db.exec("ALTER TABLE companies ADD COLUMN quotes INTEGER NOT NULL DEFAULT 0");
      if (!this.db.prepare("SELECT 1 FROM pragma_table_info('audit') WHERE name='detail'").get())
        this.db.exec("ALTER TABLE audit ADD COLUMN detail TEXT NOT NULL DEFAULT ''");
    });
  }
  close() {
    this.db.close();
  }
  backup(path: string) {
    if (!(this.db instanceof NodeSqlite.DatabaseSync))
      throw new Problem("Use an encrypted backup while live encryption is on.", 403);
    return NodeSqlite.backup(this.db, path);
  }
  snapshotBytes() {
    return serializeBooks(this.db);
  }
  private transaction<T>(write: boolean, fn: () => T) {
    this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if ("inTransaction" in this.db ? this.db.inTransaction : this.db.isTransaction)
        this.db.exec("ROLLBACK");
      throw error;
    }
  }
  read(companyId: string | null) {
    return this.transaction(false, () => this.snapshot(companyId));
  }
  readJson(companyId: string | null, paged = false, member?: Member) {
    check(!member || companyId === member.companyId, "Company access denied.", 403);
    const header = this.transaction(false, () => this.snapshot(companyId, true, member));
    return booksJson(this.db, header, paged);
  }
  revision(companyId: string) {
    const row = this.db.prepare("SELECT revision FROM companies WHERE id=?").get(companyId);
    return row ? Number(row.revision) : undefined;
  }
  private companies(member?: Member): Books["companies"] {
    if (member)
      return this.db
        .prepare("SELECT id,json_extract(profile,'$.name') AS name FROM companies WHERE id=?")
        .all(member.companyId) as Books["companies"];
    return this.db
      .prepare("SELECT id,json_extract(profile,'$.name') AS name FROM companies ORDER BY rowid")
      .all() as Books["companies"];
  }
  private snapshot(companyId: string | null, headerOnly = false, member?: Member): Books {
    const companies = this.companies(member);
    const books: Books = {
      companies,
      company: null,
      revision: 0,
      parties: [],
      quotations: [],
      orders: [],
      invoices: [],
      notes: [],
      payments: [],
      postings: [],
      vouchers: [],
      advances: [],
      portalRecords: [],
      customAccounts: [],
      stockItems: [],
      warehouses: [],
      reconciliations: [],
      audit: [],
    };
    const id = companyId ?? companies[0]?.id;
    if (id === undefined) return books;
    const row = this.db.prepare("SELECT profile,revision FROM companies WHERE id=?").get(id);
    check(row, "Company not found.", 404);
    books.company = JSON.parse(String(row.profile));
    books.revision = Number(row.revision);
    if (headerOnly) return books;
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
      } else books[entry.collection as Collection]!.push(JSON.parse(String(entry.data)));
    }
    return books;
  }
  execute(value: unknown): Books;
  execute(value: unknown, compact: boolean, member?: Member): Books | VoucherResult;
  execute(
    value: unknown,
    compact: boolean | "changes-v1",
    member?: Member,
  ): Books | VoucherResult | Changes;
  execute(
    value: unknown,
    compact: boolean | "changes-v1" = false,
    member?: Member,
  ): Books | VoucherResult | Changes {
    validate(value);
    const { companyId, command, revision, requestId } = value;
    if (member) {
      check(canSave(member, command), "This account cannot make that change.", 403);
      check(companyId === member.companyId, "Company access denied.", 403);
    }
    // Keep existing owner digests valid. A staff retry follows the account through role or name changes.
    const digest = NodeCrypto.createHash("sha256")
      .update(JSON.stringify(member ? [member.id, value] : value))
      .digest("hex");
    return this.transaction(true, () => {
      const prior = this.db
        .prepare("SELECT company,digest FROM audit WHERE request=?")
        .get(requestId);
      if (prior) {
        check(
          prior.digest === digest && (!member || prior.company === member.companyId),
          "Request ID already used.",
          409,
        );
        return this.snapshot(String(prior.company), false, member);
      }
      const id = companyId ?? NodeCrypto.randomUUID();
      const changes: Pick<Changes, "edits" | "logos" | "profile"> | undefined =
        compact === "changes-v1" && companyId !== null ? { edits: [] } : undefined;
      let target = id;
      let change: ReturnType<typeof applyVoucher> | undefined;
      let detail = "";
      if (command.type === "createCompany" || command.type === "updateCompany") {
        record(command.details);
        const name = field(command.details.name, 160, true);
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
        let applied;
        this.pending = changes;
        try {
          applied = this.apply(
            company,
            command,
            (value) => {
              detail = value;
            },
            member,
          );
        } finally {
          this.pending = undefined;
        }
        if (typeof applied === "string") target = applied;
        else {
          change = applied;
          target = applied.voucher.id;
        }
        if (
          command.type === "setPeriodLock" ||
          command.type === "closeYear" ||
          command.type === "closeMonth"
        )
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
      if (member) {
        const { username, role, id: memberId } = member;
        const actor = "Staff actor " + JSON.stringify({ username, role, id: memberId });
        detail = detail ? actor + " · " + detail : actor;
      }
      this.db.prepare("UPDATE companies SET revision=revision+1 WHERE id=?").run(id);
      this.db
        .prepare(
          "INSERT INTO audit(request,digest,company,revision,action,target,detail) VALUES(?,?,?,?,?,?,?)",
        )
        .run(requestId, digest, id, revision + 1, command.type, target, detail);
      if (compact && (change || changes)) {
        const event = this.db
          .prepare(
            "SELECT revision, action, target, detail, strftime('%Y-%m-%dT%H:%M:%SZ',created) AS created FROM audit WHERE request=?",
          )
          .get(requestId) as unknown as VoucherResult["event"];
        if (!change && changes)
          return {
            kind: "changes-v1" as const,
            companyId: id,
            companies: this.companies(member),
            event,
            ...changes,
          };
        check(change);
        return {
          kind: "voucher-v1" as const,
          companyId: id,
          companies: this.companies(member),
          revision: revision + 1,
          ...change,
          event,
        };
      }
      return this.snapshot(id, false, member);
    });
  }
  private remove(company: string, collection: Collection, id: string) {
    this.db
      .prepare("DELETE FROM entries WHERE company=? AND collection=? AND id=?")
      .run(company, collection, id);
    this.pending?.edits.push({ collection, id, value: null });
  }
  private put(company: string, collection: Collection, entry: Entry) {
    if ("company" in entry && entry.company.template.logo?.startsWith("data:")) {
      const src = entry.company.template.logo;
      const key = "logo-" + NodeCrypto.createHash("sha256").update(src).digest("hex");
      this.db
        .prepare("INSERT OR IGNORE INTO entries(company,collection,id,data) VALUES(?,'logos',?,?)")
        .run(company, key, JSON.stringify({ key, src }));
      if (this.pending) (this.pending.logos ??= {})[key] = src;
      entry = {
        ...entry,
        company: { ...entry.company, template: { ...entry.company.template, logo: key } },
      };
    }
    this.db
      .prepare(`INSERT INTO entries(company,collection,id,data) VALUES(?,?,?,?)
      ON CONFLICT(company,collection,id) DO UPDATE SET data=excluded.data`)
      .run(company, collection, entry.id, JSON.stringify(entry));
    this.pending?.edits.push({ collection, id: entry.id, value: entry });
    return entry.id;
  }
  private apply(
    company: Company,
    c: Exclude<Command, { type: "createCompany" }>,
    describe: (value: string) => void = () => {},
    staff?: Member,
  ): string | ReturnType<typeof applyVoucher> {
    const id = company.id;
    // Load only the records used by a command. Preserve insertion order for grouped payments.
    const entries = <K extends Collection>(collection: K): NonNullable<Books[K]> =>
      this.db
        .prepare("SELECT data FROM entries WHERE company=? AND collection=? ORDER BY rowid")
        .all(id, collection)
        .map((row) => JSON.parse(String(row.data))) as NonNullable<Books[K]>;
    const saveProfile = (updated: Company) => {
      if (this.pending) this.pending.profile = updated;
      this.db.prepare("UPDATE companies SET profile=? WHERE id=?").run(JSON.stringify(updated), id);
      return id;
    };
    const lookup = <
      K extends
        | "reconciliations"
        | "advances"
        | "invoices"
        | "parties"
        | "quotations"
        | "orders"
        | "portalRecords",
    >(
      collection: K,
      key: string,
    ) => {
      check(typeof key === "string");
      const row = this.db
        .prepare("SELECT data FROM entries WHERE company=? AND collection=? AND id=?")
        .get(id, collection, key);
      const label = {
        reconciliations: "Bank match",
        advances: "Advance",
        invoices: "Document",
        parties: "Contact",
        quotations: "Quotation",
        orders: "Purchase order",
        portalRecords: "Portal reference",
      };
      check(row, label[collection] + " not found.", 404);
      return JSON.parse(String(row.data)) as NonNullable<Books[K]>[number];
    };
    const find = (key: string) => lookup("invoices", key);
    const writable = (when: string) => {
      check(
        !company.lockedThrough || when > company.lockedThrough,
        "Books are locked through " +
          company.lockedThrough +
          ". Review the period in Audit & locks.",
      );
    };
    const requireUnmatched = (groupId: string) => {
      const used = matchedPostingIds(entries("reconciliations"));
      const rows = this.db
        .prepare(
          "SELECT id FROM entries WHERE company=? AND collection='postings' AND json_extract(data,'$.account')='Bank' AND json_extract(data,'$.groupId')=?",
        )
        .all(id, groupId);
      check(
        !rows.some((row) => used.has(String(row.id))),
        "Undo the bank match before reversing this payment.",
      );
    };
    const documentFields = (
      input: Omit<DocumentInput, "kind" | "dueDate">,
      kind: DocumentInput["kind"],
    ) => {
      const { partyId } = input;
      check(
        input.taxMode === undefined || ["local", "interstate", "none"].includes(input.taxMode),
        "Invalid tax mode.",
      );
      const party = lookup("parties", partyId);
      if (party) delete party.salesTerms;
      check(
        party &&
          (party.role === "both" || party.role === (kind === "sale" ? "customer" : "supplier")),
        "Choose a matching contact.",
      );
      check(
        Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 500,
        "Add between 1 and 500 items.",
      );
      let stockItems: Books["stockItems"] | undefined;
      const items = input.items.map((item) => {
        record(item);
        if (item.itemId !== undefined)
          validateStockLine({ stockItems: (stockItems ??= entries("stockItems")) }, item);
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
      return {
        ...(input.taxMode === undefined ? {} : { taxMode: input.taxMode }),
        placeOfSupply: field(input.placeOfSupply === undefined ? "" : input.placeOfSupply),
        shipTo: field(input.shipTo === undefined ? "" : input.shipTo, 2000),
        partyId,
        party,
        company,
        items,
        ...amounts,
        date: date(input.date),
        reference: field(input.reference),
        notes: field(input.notes, 5000),
      };
    };
    switch (c.type) {
      case "closeMonth":
      case "closeYear":
      case "setPeriodLock": {
        if (c.type === "closeMonth") {
          const month = date(c.through).slice(0, 7);
          check(c.through === monthEnd(month) && c.through < today(), "Choose a completed month.");
          check(
            !company.lockedThrough || company.lockedThrough < c.through,
            "This month is already locked.",
          );
          check(c.reviewed === true, "Confirm the monthly review.");
          const report = monthReview(
            {
              invoices: entries("invoices"),
              notes: entries("notes"),
              postings: entries("postings"),
              advances: entries("advances"),
            },
            month,
          );
          check(report.journal.balanced, "Resolve journal differences before closing this month.");
          check(!report.discrepancy, "Resolve GST posting differences before closing this month.");
        }
        if (c.type === "closeYear") {
          check(
            date(c.through).endsWith("-03-31") && c.through < today() && c.through >= "0002-03-31",
            "Choose a completed financial year ending 31 March.",
          );
          check(
            !company.lockedThrough || company.lockedThrough < c.through,
            "This financial year is already locked.",
          );
          check(
            yearEnd(entries("postings"), c.through).balanced,
            "Resolve the trial balance difference before closing this year.",
          );
        }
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
        const existing = entries("parties");
        const names = new Set(existing.map((p) => p.name.toLowerCase()));
        const gst = new Set(existing.map((p) => p.taxId.trim().toUpperCase()).filter(Boolean));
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
      case "createAccount": {
        const name = field(c.name, 80, true).normalize("NFKC").replace(/ +/g, " ");
        check(
          name.length <= 80 &&
            /^[\p{L}\p{N}]/u.test(name) &&
            !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(name),
          "Start the account name with a letter or number and use up to 80 visible characters.",
        );
        check(accountGroups.includes(c.group), "Choose a valid account group.");
        const custom = this.customAccounts(id);
        const taken = [...systemAccounts, ...custom.map((item) => item.name)];
        check(
          !taken.some((existing) => existing.toUpperCase() === name.toUpperCase()),
          "That account already exists. Check archived accounts too.",
        );
        describe(name + " · " + c.group);
        return this.put(id, "customAccounts", {
          id: NodeCrypto.randomUUID(),
          name,
          group: c.group,
        });
      }
      case "setAccountArchived": {
        check(typeof c.id === "string" && typeof c.archived === "boolean");
        const account = this.customAccounts(id).find((item) => item.id === c.id);
        check(account, "Account not found.", 404);
        check(!!account.archived !== c.archived, "The account already has this status.");
        describe((c.archived ? "Archived " : "Restored ") + account.name);
        return this.put(id, "customAccounts", { ...account, archived: c.archived });
      }
      case "importMigration": {
        check(!staff, "Only the owner can import or settle opening items.", 403);
        writable(date(c.date));
        const stockItems = entries("stockItems");
        const source = {
          stockItems,
          parties: entries("parties"),
          invoices: entries("invoices"),
          postings: entries("postings"),
        };
        let plan;
        try {
          plan = planMigration(source, c);
        } catch (error) {
          throw new Problem(error instanceof Error ? error.message : "Invalid migration.");
        }
        for (const item of plan.stock) {
          const saved = applyStockItem(
            { stockItems, orders: [], invoices: [], quotations: [] },
            { type: "saveStockItem", item },
          );
          stockItems.push(saved);
          this.put(id, "stockItems", saved);
        }
        for (const line of migrationLines(plan, c.date, NodeCrypto.randomUUID))
          this.put(id, "postings", line);
        describe(
          plan.settlement?.memo ??
            plan.stock.length +
              " stock items, " +
              plan.dues.length +
              " opening dues dated " +
              c.date,
        );
        return id;
      }
      case "importOpenings": {
        check(
          Array.isArray(c.rows) && c.rows.length > 0 && c.rows.length <= 500,
          "Import between 1 and 500 opening balances.",
        );
        writable(date(c.date));
        const history = {
          vouchers: [] as Books["vouchers"],
          customAccounts: this.customAccounts(id),
        };
        for (const row of this.db
          .prepare(
            "SELECT data FROM entries WHERE company=? AND collection='vouchers' AND json_extract(data,'$.kind')='opening'",
          )
          .iterate(id))
          history.vouchers.push(JSON.parse(String(row.data)));
        for (const row of c.rows) {
          record(row);
          const { voucher, postings } = applyVoucher(history, {
            type: "postVoucher",
            voucher: {
              kind: "opening",
              date: c.date,
              reference: "CSV import",
              memo: "Opening balance import",
              lines: [row, { account: "Opening equity", debit: row.credit, credit: row.debit }],
            },
          });
          history.vouchers.push(voucher);
          for (const line of postings) this.put(id, "postings", line);
          this.put(id, "vouchers", voucher);
        }
        describe(c.rows.length + " opening balances dated " + c.date);
        return id;
      }
      case "postVoucher":
      case "reverseVoucher": {
        // Only reversals and opening balances depend on an earlier voucher.
        const vouchers: Books["vouchers"] = [];
        if (c.type === "reverseVoucher") {
          check(typeof c.id === "string", "Invalid voucher.");
          const row = this.db
            .prepare("SELECT data FROM entries WHERE company=? AND collection='vouchers' AND id=?")
            .get(id, c.id);
          if (row) {
            const original = JSON.parse(String(row.data)) as Books["vouchers"][number];
            check(
              !staff || original.kind !== "opening",
              "Only the owner can reverse opening balances.",
              403,
            );
            vouchers.push(original);
          }
        } else if (c.voucher?.kind === "opening") {
          for (const row of this.db
            .prepare(
              "SELECT data FROM entries WHERE company=? AND collection='vouchers' AND json_extract(data,'$.kind')='opening'",
            )
            .iterate(id))
            vouchers.push(JSON.parse(String(row.data)));
        }
        const { voucher, postings } = applyVoucher(
          { vouchers, customAccounts: this.customAccounts(id) },
          c,
        );
        writable(voucher.date);
        for (const line of postings) this.put(id, "postings", line);
        this.put(id, "vouchers", voucher);
        return { voucher, postings };
      }
      case "saveWarehouse": {
        const warehouses = entries("warehouses");
        const warehouse = saveWarehouse(warehouses, c);
        const previous = warehouses.find((entry) => entry.id === c.id);
        describe(previous ? previous.name + " to " + warehouse.name : "Created " + warehouse.name);
        return this.put(id, "warehouses", warehouse);
      }
      case "transferStock": {
        const item = transferStock(this.snapshot(id), c, describe);
        return this.put(id, "stockItems", item);
      }
      case "saveStockItem": {
        const stockItems = entries("stockItems");
        const changingUnit =
          c.id !== undefined &&
          stockItems.some((item) => item.id === c.id && item.unit !== c.item?.unit);
        const item = applyStockItem(
          {
            stockItems,
            invoices: changingUnit ? entries("invoices") : [],
            orders: changingUnit ? entries("orders") : [],
            quotations: changingUnit ? entries("quotations") : [],
          },
          c,
        );
        return this.put(id, "stockItems", item);
      }
      case "reconcileBank":
      case "unreconcileBank": {
        const matching = c.type === "reconcileBank";
        const { upsert, remove } = applyReconciliation(
          {
            company,
            reconciliations: entries("reconciliations"),
            postings: matching
              ? this.db
                  .prepare(
                    "SELECT data FROM entries WHERE company=? AND collection='postings' AND json_extract(data,'$.account')='Bank' ORDER BY rowid",
                  )
                  .all(id)
                  .map((row) => JSON.parse(String(row.data)))
              : [],
            payments: matching ? entries("payments") : [],
          },
          c,
        );
        for (const match of upsert) writable(match.date);
        for (const key of remove) writable(lookup("reconciliations", key).date);
        for (const match of upsert) this.put(id, "reconciliations", match);
        for (const key of remove) this.remove(id, "reconciliations", key);
        return upsert[0]?.id ?? remove[0] ?? id;
      }
      case "updateCompany": {
        const updated = { ...company, ...profile(id, c, company.template, company.taxId) };
        if (c.resetNumbersByFY !== undefined) {
          check(
            typeof c.resetNumbersByFY === "boolean",
            "Invalid financial year numbering option.",
          );
          updated.resetNumbersByFY = c.resetNumbersByFY;
          if (!!company.resetNumbersByFY !== c.resetNumbersByFY)
            describe(
              c.resetNumbersByFY
                ? "Annual document numbering enabled"
                : "Continuous document numbering enabled",
            );
        }
        check(
          !updated.resetNumbersByFY || updated.prefix.length <= 5,
          "Use up to 5 prefix characters for financial year numbering.",
        );
        if (c.salesPaymentDays !== undefined) {
          check(
            Number.isInteger(c.salesPaymentDays) &&
              c.salesPaymentDays >= 0 &&
              c.salesPaymentDays <= 3650,
            "Enter sales payment terms from 0 to 3,650 days.",
          );
          updated.salesPaymentDays = c.salesPaymentDays;
        }
        return saveProfile(updated);
      }
      case "saveTemplate": {
        const t = c.template;
        record(t);
        check(
          ["modern", "classic", "minimal"].includes(t.layout) &&
            typeof t.accent === "string" &&
            /^#[\da-fA-F]{6}$/.test(t.accent) &&
            typeof t.showTax === "boolean" &&
            (t.font === undefined || ["serif", "sans", "mono"].includes(t.font)) &&
            (t.spacing === undefined || ["compact", "normal", "roomy"].includes(t.spacing)) &&
            (t.heading === undefined || ["left", "right"].includes(t.heading)) &&
            (t.rules === undefined || ["lines", "grid", "plain"].includes(t.rules)),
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
            ...(t.font ? { font: t.font } : {}),
            ...(t.spacing ? { spacing: t.spacing } : {}),
            ...(t.heading ? { heading: t.heading } : {}),
            ...(t.rules ? { rules: t.rules } : {}),
            accent: t.accent,
            title: field(t.title, 120, true),
            footer: field(t.footer, 2000),
            terms: field(t.terms, 4000),
            showTax: t.showTax,
          },
        });
      }
      case "saveParty": {
        const previous = c.id !== undefined ? lookup("parties", c.id) : undefined;
        const data = details(c.party, previous?.taxId);
        check(["customer", "supplier", "both"].includes(c.party.role), "Invalid contact role.");
        let salesTerms = previous?.salesTerms;
        if (c.party.salesTerms !== undefined) {
          const terms = c.party.salesTerms;
          record(terms);
          const { creditLimit, discountBps, prices } = terms;
          check(c.party.role !== "supplier", "Sales terms require a customer.");
          check(
            creditLimit === undefined || (Number.isSafeInteger(creditLimit) && creditLimit >= 0),
            "Invalid credit limit.",
          );
          check(
            discountBps === undefined ||
              (Number.isSafeInteger(discountBps) && discountBps >= 0 && discountBps <= 10000),
            "Invalid customer discount.",
          );
          check(Array.isArray(prices) && prices.length <= 500, "Use up to 500 customer rates.");
          const units = new Map(
            (prices.length ? entries("stockItems") : []).map((item) => [item.id, item.unit]),
          );
          const seen = new Set<string>();
          salesTerms = {
            ...(creditLimit !== undefined && { creditLimit }),
            ...(discountBps !== undefined && { discountBps }),
            prices: prices.map((price) => {
              record(price);
              check(
                typeof price.itemId === "string" &&
                  typeof price.unit === "string" &&
                  units.get(price.itemId) === price.unit &&
                  !seen.has(price.itemId),
                "Choose distinct stock items with current units.",
              );
              check(Number.isSafeInteger(price.rate) && price.rate >= 0, "Invalid customer rate.");
              seen.add(price.itemId);
              return { itemId: price.itemId, unit: price.unit, rate: price.rate };
            }),
          };
          describe("Customer sales terms updated with " + prices.length + " special rates");
        }
        return this.put(id, "parties", {
          ...data,
          ...(salesTerms && c.party.role !== "supplier" && { salesTerms }),
          id: c.id ?? NodeCrypto.randomUUID(),
          role: c.party.role,
        });
      }
      case "startSalesOrder": {
        const q = lookup("quotations", c.id);
        const when = today();
        check(
          quotationStatus(q, when) === "accepted" &&
            !q.invoiceId &&
            !q.salesOrder &&
            q.date <= when,
          "Choose an accepted, unexpired quotation without an order.",
        );
        documentFields(q, "sale");
        const salesOrder = { number: "SO-" + q.number, date: when };
        describe(salesOrder.number + " from " + q.number);
        return this.put(id, "quotations", { ...q, salesOrder });
      }
      case "voidFulfillment": {
        check(c.kind === "sale" || c.kind === "purchase", "Invalid order type.");
        const source = c.kind === "sale" ? lookup("quotations", c.id) : lookup("orders", c.id);
        const movement = source.fulfillments?.find((m) => m.id === c.movementId);
        check(movement?.status === "issued", "Choose an active delivery or receipt.");
        writable(movement.date);
        const reason = field(c.reason, 300, true);
        check(
          !entries("invoices").some(
            (d) => d.status !== "void" && d.fulfillment?.movementId === movement.id,
          ),
          "Delete linked drafts and void issued documents before cancelling this movement.",
        );
        const fulfillments = source.fulfillments!.map((m) =>
          m === movement ? { ...m, status: "void" as const, voidReason: reason } : m,
        );
        describe(movement.number + " - " + reason);
        return "validUntil" in source
          ? this.put(id, "quotations", { ...source, fulfillments })
          : this.put(id, "orders", { ...source, fulfillments });
      }
      case "recordFulfillment":
      case "billFulfillment": {
        check(c.kind === "sale" || c.kind === "purchase", "Invalid order type.");
        const source = c.kind === "sale" ? lookup("quotations", c.id) : lookup("orders", c.id);
        const when = today();
        check(
          !source.invoiceId &&
            source.date <= when &&
            ("validUntil" in source
              ? source.salesOrder && source.status === "accepted"
              : source.status === "confirmed"),
          "Choose an active sales or purchase order.",
        );
        const items = fulfillmentLines(
          source,
          c,
          c.type === "billFulfillment" ? entries("invoices") : [],
        );
        const fields = documentFields({ ...source, items, date: when }, c.kind);
        const base = {
          ...fields,
          id: NodeCrypto.randomUUID(),
          kind: c.kind,
          paid: 0,
          dueDate: when,
        };
        const number = "validUntil" in source ? source.salesOrder!.number : source.number;
        if (c.type === "billFulfillment") {
          check(fields.total > 0, "Choose billable lines.");
          const draft: Invoice = {
            ...base,
            number: "",
            status: "draft",
            reference: c.kind === "sale" ? number : "",
            dueDate: paymentDueDate(when, "validUntil" in source ? (source.paymentDays ?? 0) : 0),
            fulfillment: { orderId: c.id, movementId: c.movementId, quantities: c.quantities },
          };
          describe(
            number +
              " - Draft for " +
              source.fulfillments!.find((m) => m.id === c.movementId)!.number +
              " - " +
              items.map((i) => i.quantity).join(", "),
          );
          return this.put(id, "invoices", draft);
        }
        writable(when);
        const prior = source.fulfillments ?? [];
        const entry = {
          ...base,
          number: (c.kind === "sale" ? "DC-" : "GR-") + number + "-" + (prior.length + 1),
          status: "issued" as const,
          orderId: c.id,
          quantities: c.quantities,
        };
        const fulfillments = [...prior, entry];
        describe(
          entry.number +
            " - " +
            items
              .map((i) => i.quantity + " " + i.description)
              .join(", ")
              .slice(0, 500),
        );
        return "validUntil" in source
          ? this.put(id, "quotations", { ...source, fulfillments })
          : this.put(id, "orders", { ...source, fulfillments });
      }
      case "saveOrder":
      case "confirmOrder":
      case "cancelOrder":
      case "convertOrder": {
        const { order, draft } = applyPurchaseOrder(c, {
          previous: c.id === undefined ? undefined : lookup("orders", c.id),
          documentFields,
          date,
          field,
          when: today(),
          nextNumber: () => {
            // Cancelled orders keep their number. All writes hold the same SQLite transaction.
            const row = this.db
              .prepare(
                "SELECT COUNT(*)+1 AS n FROM entries WHERE company=? AND collection='orders'",
              )
              .get(id);
            return "PO-" + String(row?.n).padStart(5, "0");
          },
        });
        if (draft) this.put(id, "invoices", draft);
        describe(order.number + " · " + order.status);
        return this.put(id, "orders", order);
      }
      case "saveQuotation": {
        const previous = c.id === undefined ? undefined : lookup("quotations", c.id);
        check(!previous || previous.status === "draft", "Only draft quotations can be edited.");
        const input = c.quotation;
        record(input);
        check(input.taxMode !== undefined, "Choose a tax mode.");
        const fields = documentFields(input, "sale");
        check(fields.total > 0, "Quotation total must be positive.");
        check(date(input.validUntil) >= fields.date, "Validity ends before the quotation date.");
        const terms = field(input.terms, 4000);
        const days = input.paymentDays;
        check(
          days === undefined || (Number.isSafeInteger(days) && days >= 0 && days <= 3650),
          "Enter whole payment days from 0 to 3650.",
        );
        const number =
          previous?.number ??
          "QT-" +
            String(
              this.db
                .prepare("UPDATE companies SET quotes=quotes+1 WHERE id=? RETURNING quotes")
                .get(id)?.quotes,
            ).padStart(5, "0");
        const quotation: Quotation = {
          ...fields,
          taxMode: input.taxMode,
          validUntil: input.validUntil,
          ...(days !== undefined ? { paymentDays: days } : {}),
          terms,
          id: previous?.id ?? NodeCrypto.randomUUID(),
          number,
          status: "draft",
        };
        describe(number + (previous ? " · Updated draft" : " · Created draft"));
        return this.put(id, "quotations", quotation);
      }
      case "deleteQuotation": {
        const q = lookup("quotations", c.id);
        check(q.status === "draft", "Only draft quotations can be deleted.");
        this.remove(id, "quotations", q.id);
        describe(q.number + " · Deleted draft");
        return q.id;
      }
      case "setQuotationStatus":
      case "convertQuotation": {
        const q = lookup("quotations", c.id);
        const when = today();
        check(quotationStatus(q, when) !== "expired", "This quotation has expired.");
        check(when >= q.date, "The quotation date is in the future.");
        if (c.type === "setQuotationStatus") {
          check(
            (q.status === "draft" && c.status === "sent") ||
              (q.status === "sent" && (c.status === "accepted" || c.status === "declined")),
            "Invalid quotation status change.",
          );
          describe(q.number + " · " + q.status + " → " + c.status);
          return this.put(id, "quotations", { ...q, status: c.status });
        }
        check(
          q.status === "accepted" && !q.invoiceId && !q.salesOrder,
          "Only unconverted accepted quotations can be converted.",
        );
        const draft: Invoice = {
          ...documentFields(q, "sale"),
          id: NodeCrypto.randomUUID(),
          quotationId: q.id,
          quotationTerms: q.terms,
          kind: "sale",
          number: "",
          status: "draft",
          paid: 0,
          date: when,
          dueDate: paymentDueDate(when, q.paymentDays ?? 0),
          reference: q.reference || q.number,
        };
        this.put(id, "invoices", draft);
        describe(q.number + " · Created sales draft " + draft.id);
        return this.put(id, "quotations", { ...q, status: "converted", invoiceId: draft.id });
      }
      case "deleteDraft": {
        const draft = find(c.id);
        check(draft.status === "draft", "Only drafts can be deleted.");
        if (draft.purchaseOrderId) {
          const order = lookup("orders", draft.purchaseOrderId);
          check(
            order.invoiceId === draft.id && order.status === "converted",
            "The purchase order link has changed.",
          );
          delete order.invoiceId;
          order.status = "confirmed";
          this.put(id, "orders", order);
          describe(order.number + " · Removed bill draft link");
        }
        if (draft.quotationId) {
          const q = lookup("quotations", draft.quotationId);
          check(q.invoiceId === draft.id, "The quotation link has changed.");
          delete q.invoiceId;
          q.status = "accepted";
          this.put(id, "quotations", q);
          describe(q.number + " · Removed sales draft link");
        }
        this.remove(id, "invoices", c.id);
        return c.id;
      }
      case "setRecurring":
      case "cancelRecurring":
      case "generateRecurring": {
        const source = find(c.id);
        check(
          source.kind === "sale" && source.status === "issued",
          "Choose an issued sales invoice.",
        );
        if (c.type === "setRecurring") {
          check(!source.recurringSourceId, "Manage recurring drafts on the original invoice.");
          check(!source.recurring, "This invoice already repeats.");
          const first = date(c.firstDate);
          check(first > source.date, "Choose a date after the invoice date.");
          check(
            !source.lastRecurringDate || first > source.lastRecurringDate,
            "Choose a date after the last generated draft.",
          );
          writable(first);
          check(recurringDueDate(source, first), "Due date is out of range.");
          describe(source.number + " monthly from " + first);
          return this.put(id, "invoices", {
            ...source,
            recurring: { anchorDate: first, nextDate: first },
          });
        }
        const schedule = source.recurring;
        check(
          schedule && schedule.nextDate === c.nextDate,
          "Schedule changed. Refresh and try again.",
          409,
        );
        if (c.type === "cancelRecurring") {
          delete source.recurring;
          describe(source.number + " stopped before " + schedule.nextDate);
          return this.put(id, "invoices", source);
        }
        const when = date(schedule.nextDate);
        check(when <= today(), "This draft is not due yet.");
        writable(when);
        const dueDate = recurringDueDate(source, when);
        check(dueDate, "Due date is out of range.");
        const draft: Invoice = {
          ...documentFields({ ...source, date: when, reference: "" }, "sale"),
          kind: "sale",
          status: "draft",
          number: "",
          id: NodeCrypto.randomUUID(),
          recurringSourceId: source.id,
          paid: 0,
          dueDate,
        };
        const nextDate = nextMonthlyDate(schedule.anchorDate, when);
        this.put(id, "invoices", {
          ...source,
          lastRecurringDate: when,
          recurring: { ...schedule, nextDate },
        });
        describe("Monthly draft from " + source.number + " for " + when);
        return this.put(id, "invoices", draft);
      }
      case "setIssueApproval": {
        check(
          !staff && typeof c.enabled === "boolean",
          "Only the owner can change approval policy.",
          403,
        );
        check(!!company.requireIssueApproval !== c.enabled, "Approval policy already set.");
        describe(
          c.enabled
            ? "Owner approval required for staff invoices and bills"
            : "Staff posting restored for accountants",
        );
        return saveProfile({ ...company, requireIssueApproval: c.enabled });
      }
      case "approveAndIssue":
      case "returnDraft": {
        check(!staff, "Only the owner can review drafts.", 403);
        const draft = find(c.id);
        const review = draft.approval;
        check(
          draft.status === "draft" &&
            review &&
            !review.returned &&
            review.revision === c.draftRevision,
          "Draft changed. Review the latest version.",
          409,
        );
        const summary =
          draft.kind + " draft revision " + review.revision + " from " + review.submittedBy;
        if (c.type === "returnDraft") {
          const returned = field(c.reason, 300, true);
          describe("Owner returned " + summary + " - " + returned);
          return this.put(id, "invoices", { ...draft, approval: { ...review, returned } });
        }
        check(
          JSON.stringify({ ...draft.party, salesTerms: undefined }) ===
            JSON.stringify({ ...lookup("parties", draft.partyId), salesTerms: undefined }) &&
            JSON.stringify({ ...draft.company, requireIssueApproval: undefined }) ===
              JSON.stringify({ ...company, requireIssueApproval: undefined }),
          "Company or contact changed. Save the draft again before approving.",
          409,
        );
        describe("Owner approved and issued " + summary);
        return this.apply(company, {
          type: "saveInvoice",
          id: draft.id,
          invoice: draft,
          issue: true,
        });
      }
      case "saveInvoice": {
        check(
          !staff || !company.requireIssueApproval || !c.issue,
          "Owner approval required. Save a draft for review.",
          403,
        );
        const input = c.invoice;
        record(input);
        const { kind, partyId } = input;
        check((kind === "sale" || kind === "purchase") && typeof c.issue === "boolean");
        const prev = c.id === undefined ? undefined : find(c.id);
        if (prev) {
          check(
            !prev.purchaseOrderId || prev.partyId === partyId,
            "Keep the supplier from the linked purchase order.",
          );
          check(
            prev.status === "draft" && prev.kind === kind,
            "Only drafts of the same kind can be edited.",
          );
          check(
            !prev.quotationId || prev.partyId === partyId,
            "Keep the customer from the linked quotation.",
          );
        }
        const fields = documentFields(input, kind);
        if (prev?.fulfillment) {
          const source =
            kind === "sale"
              ? lookup("quotations", prev.fulfillment.orderId)
              : lookup("orders", prev.fulfillment.orderId);
          const movement = source.fulfillments?.find((m) => m.id === prev.fulfillment?.movementId);
          check(
            movement?.status === "issued" && fields.date >= movement.date,
            "The bill date cannot precede the delivery or receipt.",
          );
          if ("validUntil" in source && source.paymentDays !== undefined)
            check(
              input.dueDate === paymentDueDate(fields.date, source.paymentDays),
              "Keep the accepted payment period.",
            );
          check(
            prev.partyId === partyId &&
              fields.taxMode === prev.taxMode &&
              JSON.stringify(fields.items) === JSON.stringify(prev.items),
            "Keep the order contact, tax mode and lines. Delete this draft to change quantities.",
          );
        }
        check(date(input.dueDate) >= fields.date, "Due date precedes document date.");
        const quote = prev?.quotationId ? lookup("quotations", prev.quotationId) : undefined;
        if (quote?.paymentDays !== undefined)
          check(
            input.dueDate === paymentDueDate(fields.date, quote.paymentDays),
            "Use the accepted quotation’s payment period.",
          );
        check(!c.issue || fields.total > 0, "Document total must be positive.");
        const invoice: Invoice = {
          ...fields,
          ...(quote ? { quotationId: quote.id, quotationTerms: quote.terms } : {}),
          ...(prev?.recurringSourceId ? { recurringSourceId: prev.recurringSourceId } : {}),
          ...(prev?.fulfillment ? { fulfillment: prev.fulfillment } : {}),
          ...(prev?.purchaseOrderId ? { purchaseOrderId: prev.purchaseOrderId } : {}),
          id: c.id ?? NodeCrypto.randomUUID(),
          kind,
          paid: 0,
          dueDate: input.dueDate,
          status: c.issue ? "issued" : "draft",
          number: "",
        };
        if (staff && company.requireIssueApproval) {
          const revision = this.revision(id)! + 1;
          invoice.approval = { revision, submittedBy: staff.username };
          describe("Submitted " + kind + " draft revision " + revision + " for owner approval");
        } else if (prev?.approval) {
          describe(
            c.issue
              ? "Owner issued from draft revision " + prev.approval.revision
              : "Previous approval request cleared by edit",
          );
        }
        if (c.issue) {
          check(invoice.date <= today(), "Future documents can only be saved as drafts.");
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
          const series = [company.prefix, ...(kind === "purchase" ? ["PUR"] : [])];
          let sequence = Number(row?.n);
          if (company.resetNumbersByFY) {
            const start =
              Number(invoice.date.slice(0, 4)) - (invoice.date.slice(5, 7) < "04" ? 1 : 0);
            // Include voids and every prefix so neither can restart a series.
            const last = this.db
              .prepare(`SELECT MAX(json_extract(data,'$.fiscalSequence')) AS n
              FROM entries WHERE company=? AND collection='invoices'
              AND json_extract(data,'$.kind')=? AND json_extract(data,'$.fiscalStart') IS NOT NULL
              AND json_extract(data,'$.fiscalStart')=?`)
              .get(id, kind, start);
            invoice.issueSequence = sequence;
            invoice.fiscalStart = start;
            sequence = Number(last?.n ?? 0) + 1;
            invoice.fiscalSequence = sequence;
            series.push(String(start).slice(-2) + String(start + 1).slice(-2));
          }
          invoice.number = [...series, String(sequence).padStart(5, "0")].join("-");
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
      case "issueNote":
      case "reverseNote": {
        const notes = this.db
          .prepare("SELECT data FROM entries WHERE company=? AND collection='notes' ORDER BY rowid")
          .all(id)
          .map((row) => JSON.parse(String(row.data)) as Note);
        let invoice: Invoice;
        let note: Note;
        if (c.type === "issueNote") {
          invoice = find(c.invoiceId);
          check(date(c.date) >= invoice.date, "Return precedes document date.");
          check(c.date <= today(), "A return cannot be in the future.");
          writable(c.date);
          const earliest = earliestNoteDate(invoice, notes);
          check(
            c.date >= earliest,
            "Return precedes the latest active return on " + earliest + ".",
          );
          const reason = field(c.reason, 500, true);
          note = issueNote(invoice, notes, { ...c, reason });
          if (note.refund) {
            const later = this.db
              .prepare(
                "SELECT 1 FROM entries WHERE company=? AND collection='postings' AND json_extract(data,'$.invoiceId')=? AND json_extract(data,'$.date')>? LIMIT 1",
              )
              .get(id, invoice.id, note.date);
            check(!later, "Choose a refund date on or after the latest document activity.");
          }
        } else {
          const original = notes.find((entry) => entry.id === c.id);
          check(original, "Note not found.", 404);
          writable(original.date);
          invoice = find(original.invoiceId);
          if (original.refund?.method === "bank") requireUnmatched(original.id);
          note = reverseNote(invoice, notes, original);
        }
        const credited = (invoice.credited ?? 0) + (note.reversed ? -note.total : note.total);
        const label = note.kind === "credit" ? "Credit note " : "Debit note ";
        const memo =
          (note.reversed ? "Reverse " : "") + label + note.number + " · " + invoice.number;
        const detail = memo + (note.refund ? " / Refund " + note.refund.reference : "");
        describe(detail + " / " + note.reason);
        this.post(invoice, note.date, detail, note, note.reversed);
        const refund = note.refund?.amount ?? 0;
        const paid = invoice.paid + (note.reversed ? refund : -refund);
        check(paid >= 0 && paid <= invoice.total - credited, "Invalid refund balance.");
        this.put(id, "invoices", { ...invoice, credited, paid });
        return this.put(id, "notes", note);
      }
      case "recordPortal": {
        const invoice = find(c.invoiceId);
        check(
          invoice.kind === "sale" && invoice.status === "issued",
          "Choose an issued sales invoice.",
        );
        check(c.kind === "irn" || c.kind === "eway", "Select an IRN or individual e-way bill.");
        const irn = c.kind === "irn";
        const when = date(c.date);
        check(
          when >= invoice.date && when <= indiaDate(),
          "Enter a date from the invoice date through today.",
        );
        const number = field(c.number, 64, true).toLowerCase();
        if (irn)
          check(/^[a-f0-9]{64}$/.test(number), "Enter the 64 hexadecimal characters of the IRN.");
        else
          check(
            /^\d{12}(?:\d{2})?$/.test(number),
            "Enter a 12 or 14 digit individual e-way bill number.",
          );
        const ack = field(c.ack === undefined ? "" : c.ack, 15);
        check(
          !irn || (c.movement === undefined && c.transport === undefined),
          "Shipment details belong to an e-way bill.",
        );
        const transport =
          c.transport === undefined
            ? undefined
            : shipmentTransport(c.transport, invoice.date, indiaDate());
        const vehicle = field(
          c.vehicle === undefined ? (transport?.vehicle ?? "") : c.vehicle,
          20,
        ).toUpperCase();
        check(!transport || vehicle === (transport.vehicle ?? ""), "Check the shipment vehicle.");
        const movement =
          c.movement === undefined && !transport
            ? undefined
            : shipmentAddresses(
                c.movement === undefined ? {} : c.movement,
                invoice,
                transport?.distance,
              );
        const validThrough = c.validThrough === undefined ? "" : c.validThrough;
        check(
          typeof validThrough === "string" &&
            (!validThrough || (!irn && date(validThrough) >= when)),
          "Check the e-way bill validity date.",
        );
        check(
          !vehicle || (!irn && /^[A-Z0-9][A-Z0-9 -]{0,19}$/.test(vehicle)),
          "Check the e-way bill vehicle number.",
        );
        check(
          !ack || (irn && /^\d{15}$/.test(ack)),
          "Enter a 15 digit IRN acknowledgement number or leave it blank.",
        );
        check(
          !this.db
            .prepare(
              "SELECT 1 FROM entries WHERE company=? AND collection='portalRecords' AND json_extract(data,'$.number')=? AND json_extract(data,'$.inactive') IS NOT 'mistake' LIMIT 1",
            )
            .get(id, number),
          "This number has already been recorded.",
        );
        if (irn)
          check(
            !this.db
              .prepare(
                "SELECT 1 FROM entries WHERE company=? AND collection='portalRecords' AND json_extract(data,'$.invoiceId')=? AND json_extract(data,'$.kind')='irn' AND json_extract(data,'$.inactive') IS NULL LIMIT 1",
              )
              .get(id, invoice.id),
            "This invoice already has an active IRN.",
          );
        const reference: PortalRecord = {
          id: NodeCrypto.randomUUID(),
          invoiceId: invoice.id,
          kind: c.kind,
          date: when,
          number,
          ...(ack ? { ack } : {}),
          ...(validThrough ? { validThrough } : {}),
          ...(vehicle ? { vehicle } : {}),
          ...(movement && Object.keys(movement).length > 0 && { movement }),
          ...(transport && { transport }),
        };
        describe(
          invoice.number + " - " + (irn ? "IRN" : "E-way bill") + " ending " + number.slice(-6),
        );
        return this.put(id, "portalRecords", reference);
      }
      case "retirePortal": {
        const reference = lookup("portalRecords", c.id);
        check(!reference.inactive, "This reference is already inactive.");
        check(
          c.inactive === "cancelled" || c.inactive === "mistake",
          "Choose a correction or external cancellation.",
        );
        const reason = field(c.reason, 500, true);
        const invoice = find(reference.invoiceId);
        describe(
          invoice.number +
            " - " +
            (reference.kind === "irn" ? "IRN" : "E-way bill") +
            " ending " +
            reference.number.slice(-6) +
            " - " +
            c.inactive +
            " - " +
            reason,
        );
        return this.put(id, "portalRecords", { ...reference, inactive: c.inactive, reason });
      }
      case "voidInvoice": {
        const invoice = find(c.id);
        check(
          invoice.status === "issued" && invoice.paid === 0,
          "Only unpaid issued documents can be voided.",
        );
        check(
          !this.db
            .prepare(
              "SELECT 1 FROM entries WHERE company=? AND collection='portalRecords' AND json_extract(data,'$.invoiceId')=? AND json_extract(data,'$.inactive') IS NULL LIMIT 1",
            )
            .get(id, invoice.id),
          "Review active portal references before voiding this invoice.",
        );
        check(!invoice.credited, "Reverse the active notes before voiding this document.");
        writable(invoice.date);
        if (invoice.recurring) {
          describe("Stopped monthly drafts from " + invoice.number);
          delete invoice.recurring;
        }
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
        if (payment.method === "bank") requireUnmatched(payment.id);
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
      case "recordAdvance":
      case "refundAdvance":
      case "applyAdvance":
      case "reverseAdvance": {
        const result = advanceChange(c, {
          today: today(),
          party: (key) => lookup("parties", key),
          advance: (key) => lookup("advances", key),
          invoice: find,
          writable,
          requireUnmatched,
        });
        describe(result.detail);
        for (const line of result.postings) this.put(id, "postings", line);
        if (result.invoice) this.put(id, "invoices", result.invoice);
        return this.put(id, "advances", result.advance);
      }
      case "allocatePayment": {
        date(c.date);
        writable(c.date);
        const reference = field(c.reference);
        let parts;
        try {
          const selected = Array.isArray(c.allocations)
            ? c.allocations.map((line) => line?.invoiceId).filter((key) => typeof key === "string")
            : [];
          const invoices = this.db
            .prepare(
              "SELECT data FROM entries WHERE company=? AND collection='invoices' AND id IN (SELECT value FROM json_each(?))",
            )
            .all(id, JSON.stringify(selected))
            .map((row) => JSON.parse(String(row.data)));
          parts = validateAllocation(
            { company, parties: entries("parties"), invoices },
            c,
            today(),
          );
        } catch (err) {
          throw new Problem(err instanceof Error ? err.message : "Invalid allocation.");
        }
        const batchId = NodeCrypto.randomUUID();
        for (const { invoice, amount } of parts) {
          this.recordPayment(invoice, {
            batchId,
            amount,
            date: c.date,
            method: c.method,
            reference,
          });
        }
        describe(
          (c.kind === "sale" ? "Receipt" : "Payment") +
            " · " +
            parts.length +
            (parts.length === 1 ? " document" : " documents") +
            (reference ? " · " + reference : ""),
        );
        return batchId;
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
            p.amount <= invoice.total - invoice.paid - (invoice.credited ?? 0),
          "Enter a positive amount within the outstanding balance.",
        );
        return this.recordPayment(invoice, {
          date: p.date,
          method: p.method,
          amount: p.amount,
          reference: field(p.reference),
        });
      }
      default:
        throw new Problem("Unknown command.");
    }
  }
  private customAccounts(companyId: string): CustomAccount[] {
    return this.db
      .prepare("SELECT data FROM entries WHERE company=? AND collection='customAccounts'")
      .all(companyId)
      .map((row) => JSON.parse(String(row.data)) as CustomAccount);
  }
  private recordPayment(
    invoice: Invoice,
    values: Omit<Payment, "id" | "invoiceId" | "partyId" | "reversed">,
  ) {
    const id = invoice.company.id;
    const payment: Payment = {
      ...values,
      id: NodeCrypto.randomUUID(),
      invoiceId: invoice.id,
      partyId: invoice.partyId,
    };
    this.post(
      invoice,
      payment.date,
      (invoice.kind === "sale" ? "Receipt " : "Payment ") + invoice.number,
      payment,
    );
    this.put(id, "invoices", { ...invoice, paid: invoice.paid + payment.amount });
    return this.put(id, "payments", payment);
  }
  private post(
    invoice: Invoice,
    date: string,
    memo: string,
    source?: Payment | Note,
    reverse = false,
  ) {
    const groupId = source && !reverse ? source.id : NodeCrypto.randomUUID();
    const sale = invoice.kind === "sale";
    const line = (account: Posting["account"], amount: number) => {
      if (!amount) return;
      const signed = reverse ? -amount : amount;
      this.put(invoice.company.id, "postings", {
        id: NodeCrypto.randomUUID(),
        groupId,
        ...(reverse && source && ("method" in source || ("refund" in source && account === "Bank"))
          ? { reversesPaymentId: source.id }
          : {}),
        invoiceId: invoice.id,
        partyId: invoice.partyId,
        date,
        memo,
        account,
        debit: Math.max(signed, 0),
        credit: Math.max(-signed, 0),
      });
    };
    if (source && "method" in source) {
      line(source.method === "cash" ? "Cash" : "Bank", sale ? source.amount : -source.amount);
      line(sale ? "Receivables" : "Payables", sale ? -source.amount : source.amount);
    } else {
      const { total, subtotal, tax } = source ?? invoice;
      const direction = (sale ? 1 : -1) * (source ? -1 : 1);
      const refund = source?.refund;
      line(sale ? "Receivables" : "Payables", direction * (total - (refund?.amount ?? 0)));
      if (refund) line(refund.method === "cash" ? "Cash" : "Bank", direction * refund.amount);
      line(sale ? "Sales" : "Purchases", -direction * subtotal);
      line(sale ? "Output tax" : "Input tax", -direction * tax);
    }
  }
}
