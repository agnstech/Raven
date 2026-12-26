import * as NodePath from "node:path";
import * as NodeHttp from "node:http";
import * as NodeEvents from "node:events";
import { availableAdvance } from "../advances.ts";
import { today } from "../books.ts";
import { dayBookReport, entryTotals } from "../dayBook.ts";
import { stockBalances } from "../inventory.ts";
import { quotationStatus } from "../quotations.ts";
import { voucherAccounts } from "../vouchers.ts";

const uuid = { type: "string", pattern: "^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$" };
const calendarDate = { type: "string", format: "date", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" };
const uuidPattern = new RegExp(uuid.pattern);
const datePattern = new RegExp(calendarDate.pattern);
const voucherKinds = ["expense", "transfer", "capital", "opening", "journal"];
const quotationStates = ["draft", "sent", "accepted", "declined", "converted"];
const page = {
  offset: { type: "integer", minimum: 0, maximum: 1000000 },
  limit: { type: "integer", minimum: 1, maximum: 50 },
};
const tools = [
  [
    "aara_summary",
    "Issued sales and purchases net of returns including tax, paid and open amounts in INR paise. Paid already includes applied advances.",
    {},
  ],
  [
    "aara_outstanding",
    "Unpaid or partly paid issued documents by earliest due date. Default 20 rows.",
    {
      ...page,
      kind: { type: "string", enum: ["sale", "purchase"] },
      partyId: uuid,
    },
  ],
  [
    "aara_advances",
    "Customer (sale) and supplier (purchase) advances by newest date with applications, refunds and current available amounts in INR paise. Includes reversed history. Default 20 advances.",
    {
      ...page,
      kind: { type: "string", enum: ["sale", "purchase"] },
      partyId: uuid,
      availableOnly: { type: "boolean" },
    },
  ],
  [
    "aara_party_ledger",
    "Receivables and Payables postings for one party in insertion order, debit minus credit balances across all rows. Default 20 rows.",
    { ...page, partyId: uuid },
    ["partyId"],
  ],
  [
    "aara_stock",
    "Current item quantities in catalog order. lowOnly includes all items at or below reorder level, including negative balances. Default 20 rows.",
    { ...page, itemId: uuid, lowOnly: { type: "boolean" } },
  ],
  [
    "aara_vouchers",
    "Vouchers by newest date with original debit and credit lines in INR paise. Includes reversed vouchers unless filtered to posted. Default 20 rows.",
    {
      ...page,
      kind: { type: "string", enum: voucherKinds },
      status: { type: "string", enum: ["posted", "reversed"] },
    },
  ],
  [
    "aara_quotations",
    "Current quotation status by earliest valid-until date, including expiry as of the local date. Quoted totals in INR paise are not issued sales. Default 20 rows.",
    {
      ...page,
      partyId: uuid,
      status: { type: "string", enum: [...quotationStates, "expired"] },
    },
  ],
  [
    "aara_day_book",
    "Journal entries by date, including reversals. Supply inclusive from and to dates as YYYY-MM-DD. Each row includes running Cash and Bank balances. Full-period totals, imbalance count and balances repeat on every page. Money is in exact INR paise strings. Default 20 entries, maximum 50.",
    { ...page, from: calendarDate, to: calendarDate },
    ["from", "to"],
  ],
].map(([name, description, properties, required = []]) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}));

function check(ok) {
  if (!ok) throw new Error("Invalid data");
}
function id(value) {
  check(typeof value === "string" && uuidPattern.test(value));
  return value;
}
function isDate(value) {
  return (
    typeof value === "string" &&
    datePattern.test(value) &&
    !value.startsWith("0000") &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
function date(value) {
  check(isDate(value));
  return value;
}
function amount(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}
function valid(schema, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  return (
    schema.required.every((k) => Object.hasOwn(args, k)) &&
    Object.entries(args).every(([k, v]) => {
      if (!Object.hasOwn(schema.properties, k)) return false;
      const field = schema.properties[k];
      if (field === uuid) return typeof v === "string" && uuidPattern.test(v);
      if (field === calendarDate) return isDate(v);
      if (field.enum) return field.enum.includes(v);
      if (field.type === "boolean") return typeof v === "boolean";
      return Number.isInteger(v) && v >= field.minimum && v <= field.maximum;
    })
  );
}

function ravenPort(env) {
  const port = env.RAVEN_PORT ?? "43771";
  check(/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535);
  return Number(port);
}

export async function readBooks(companyId, request = NodeHttp.get, env = process.env) {
  const port = ravenPort(env);
  const headers = { "X-Aara": "1" };
  if (env.RAVEN_ACCESS_KEY) headers.Authorization = "Bearer " + env.RAVEN_ACCESS_KEY;
  const req = request(`http://127.0.0.1:${port}/api/assistant?companyId=${id(companyId)}`, {
    headers,
    signal: AbortSignal.timeout(5000),
    agent: false,
  });
  const response = NodeEvents.once(req, "response");
  // A timeout can also emit a request error while streaming the response.
  req.on("error", () => {});
  const [res] = await response;
  try {
    check(res.statusCode === 200 && /^application\/json\b/i.test(res.headers["content-type"]));
    const chunks = [];
    let bytes = 0;
    for await (const chunk of res) {
      bytes += chunk.length;
      check(bytes <= 16 * 1024 * 1024);
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    res.destroy();
  }
}

function issued(invoice, companyId) {
  check(invoice.company.id === companyId && ["issued", "draft", "void"].includes(invoice.status));
  if (invoice.status !== "issued") return false;
  check(["sale", "purchase"].includes(invoice.kind));
  return true;
}

function stockRows(books, { itemId, lowOnly }) {
  check(Array.isArray(books.stockItems) && Array.isArray(books.invoices));
  const ids = new Set();
  for (const item of books.stockItems) {
    ids.add(id(item.id));
    amount(item.openingQty);
    amount(item.reorderLevel);
  }
  check(ids.size === books.stockItems.length && (!itemId || ids.has(itemId)));
  for (const invoice of books.invoices) {
    if (!issued(invoice, books.company.id)) continue;
    check(Array.isArray(invoice.items));
    for (const line of invoice.items) {
      if (line.itemId !== undefined) check(ids.has(line.itemId) && amount(line.quantity) > 0);
    }
  }
  const rows = [];
  for (const { item, onHand } of stockBalances(books).values()) {
    const lowStock = onHand <= item.reorderLevel;
    if ((itemId && itemId !== item.id) || (lowOnly && !lowStock)) continue;
    check(Number.isSafeInteger(Number(onHand)));
    rows.push({
      itemId: item.id,
      openingQty: item.openingQty,
      onHand: Number(onHand),
      reorderLevel: item.reorderLevel,
      lowStock,
    });
  }
  return rows;
}

function allowedVoucherAccounts({ customAccountIds = [] }) {
  check(Array.isArray(customAccountIds));
  const allowed = new Set(voucherAccounts);
  for (const account of customAccountIds) {
    check(!allowed.has(id(account)));
    allowed.add(account);
  }
  return allowed;
}

function voucherRow(v, allowed) {
  check(
    voucherKinds.includes(v.kind) && (v.reversed === undefined || typeof v.reversed === "boolean"),
  );
  check(Array.isArray(v.lines) && v.lines.length >= 2 && v.lines.length <= allowed.size);
  let debits = 0,
    credits = 0;
  const accounts = new Set();
  const lines = v.lines.map(({ account, debit, credit }) => {
    check(allowed.has(account) && !accounts.has(account));
    accounts.add(account);
    debits = amount(debits + amount(debit));
    credits = amount(credits + amount(credit));
    check(debit === 0 ? credit > 0 : credit === 0);
    return { account, debit, credit };
  });
  check(debits === credits);
  return {
    voucherId: id(v.id),
    date: date(v.date),
    kind: v.kind,
    status: v.reversed ? "reversed" : "posted",
    amount: debits,
    lines,
  };
}

const saleAccounts = ["Cash", "Bank", "Receivables", "Sales", "Output tax"];
const purchaseAccounts = ["Cash", "Bank", "Payables", "Purchases", "Input tax"];

function documentIndex(books) {
  check(Array.isArray(books.parties) && Array.isArray(books.invoices));
  const parties = new Set(books.parties.map((party) => id(party.id)));
  const invoices = new Map();
  for (const invoice of books.invoices) {
    issued(invoice, books.company.id);
    check(!invoices.has(invoice.id) && parties.has(invoice.partyId));
    invoices.set(id(invoice.id), invoice);
  }
  return { parties, invoices };
}

function advanceIndex(books, { parties, invoices }) {
  const sources = new Map();
  function add(advance, movement) {
    check(!sources.has(id(movement.id)) && amount(movement.amount) > 0);
    check(movement.reversed === undefined || typeof movement.reversed === "boolean");
    check(date(movement.date) >= advance.date && movement.amount <= advance.amount);
    if (movement !== advance && movement.type === "apply") {
      const invoice = invoices.get(id(movement.invoiceId));
      check(invoice && invoice.kind === advance.kind && invoice.partyId === advance.partyId);
      check(invoice.status === "issued" || (invoice.status === "void" && movement.reversed));
    } else {
      check(movement === advance || movement.type === "refund");
      check(movement.method === "cash" || movement.method === "bank");
    }
    sources.set(movement.id, { advance, movement });
  }
  const { advances = [] } = books;
  check(Array.isArray(advances));
  for (const advance of advances) {
    check(parties.has(advance.partyId) && ["sale", "purchase"].includes(advance.kind));
    check(Array.isArray(advance.events));
    add(advance, advance);
    for (const event of advance.events) {
      check(!advance.reversed || event.reversed);
      add(advance, event);
    }
    sources.get(advance.id).available = amount(availableAdvance(advance));
  }
  return sources;
}

function advanceReport(books, { partyId, kind, availableOnly }, paged) {
  check(Array.isArray(books.advances));
  const sources = advanceIndex(books, documentIndex(books));
  const matches = books.advances.filter(
    (a) =>
      (!partyId || partyId === a.partyId) &&
      (!kind || kind === a.kind) &&
      (!availableOnly || sources.get(a.id).available > 0),
  );
  matches.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const page = paged(matches);
  const rows = page.rows.map((a) => {
    let applied = 0,
      refunded = 0;
    const events = a.events.map((event) => {
      if (!event.reversed) {
        if (event.type === "apply") applied += event.amount;
        else refunded += event.amount;
      }
      return {
        eventId: event.id,
        type: event.type,
        date: event.date,
        amount: event.amount,
        status: event.reversed ? "reversed" : "posted",
        ...(event.type === "apply" ? { invoiceId: event.invoiceId } : { method: event.method }),
      };
    });
    return {
      advanceId: a.id,
      partyId: a.partyId,
      kind: a.kind,
      date: a.date,
      method: a.method,
      status: a.reversed ? "reversed" : "posted",
      amount: a.amount,
      applied,
      refunded,
      available: sources.get(a.id).available,
      events,
    };
  });
  return { ...page, rows };
}

function advanceLink({ advanceId, advanceEventId, reversesAdvanceId }) {
  return advanceId === undefined ? {} : { advanceId, advanceEventId, reversesAdvanceId };
}

function checkAdvanceLine(line, sources) {
  const { advanceId, advanceEventId, reversesAdvanceId, groupId } = line;
  if (advanceId === undefined) {
    check(advanceEventId === undefined && reversesAdvanceId === undefined && !sources.has(groupId));
    return false;
  }
  const source = sources.get(advanceEventId ?? advanceId);
  check(source && source.advance.id === advanceId);
  const { advance, movement } = source;
  check(advanceEventId === (movement === advance ? undefined : movement.id));
  check(
    line.voucherId === undefined && line.partyId === advance.partyId && line.date === movement.date,
  );
  const correction = reversesAdvanceId !== undefined;
  if (correction) {
    check(movement.reversed && reversesAdvanceId === movement.id && !sources.has(id(groupId)));
    source.correctionGroup ??= groupId;
    check(source.correctionGroup === groupId);
  } else check(groupId === movement.id);
  const sale = advance.kind === "sale";
  const apply = movement !== advance && movement.type === "apply";
  check(line.invoiceId === (apply ? movement.invoiceId : ""));
  const holding = sale ? "Other liabilities" : "Other assets";
  const counterpart = apply
    ? sale
      ? "Receivables"
      : "Payables"
    : movement.method === "cash"
      ? "Cash"
      : "Bank";
  check(line.account === holding || line.account === counterpart);
  // Sale funding credits the liability. Consumption, a supplier advance or a correction flips the sign.
  let signed = sale ? -movement.amount : movement.amount;
  if (movement !== advance) signed = -signed;
  if (correction) signed = -signed;
  if (line.account === counterpart) signed = -signed;
  check(line.debit === Math.max(0, signed) && line.credit === Math.max(0, -signed));
  return true;
}

function dayBook(books, { from, to }, paged) {
  check(Array.isArray(books.postings) && Array.isArray(books.vouchers));
  const documents = documentIndex(books);
  const { invoices } = documents;
  const advances = advanceIndex(books, documents);
  const allowed = allowedVoucherAccounts(books);
  const vouchers = new Map();
  for (const voucher of books.vouchers) {
    check(voucherKinds.includes(voucher.kind) && !vouchers.has(voucher.id));
    vouchers.set(id(voucher.id), date(voucher.date));
  }
  const groups = new Map();
  for (const line of books.postings) {
    const { groupId, voucherId, invoiceId, account, debit, credit } = line;
    id(groupId);
    date(line.date);
    check(amount(debit) === 0 ? amount(credit) > 0 : credit === 0);
    if (checkAdvanceLine(line, advances)) {
      check(!vouchers.has(groupId));
    } else if (voucherId !== undefined) {
      check(
        vouchers.get(voucherId) === line.date &&
          invoiceId === "" &&
          line.partyId === "" &&
          allowed.has(account),
      );
    } else {
      const invoice = invoices.get(invoiceId);
      check(invoice && invoice.status !== "draft" && invoice.partyId === line.partyId);
      check(
        (invoice.kind === "sale" && saleAccounts.includes(account)) ||
          (invoice.kind === "purchase" && purchaseAccounts.includes(account)),
      );
    }
    const group = groups.get(groupId);
    if (!group) groups.set(groupId, { first: line, accounts: new Set([account]) });
    else {
      check(
        group.first.date === line.date &&
          group.first.advanceId === line.advanceId &&
          group.first.advanceEventId === line.advanceEventId &&
          group.first.reversesAdvanceId === line.reversesAdvanceId &&
          group.first.voucherId === voucherId &&
          group.first.invoiceId === invoiceId &&
          !group.accounts.has(account),
      );
      group.accounts.add(account);
    }
  }
  // Only vouchers affect opening adjustments. Other source descriptions are private.
  const { rows, balances } = dayBookReport(
    {
      postings: books.postings,
      vouchers: books.vouchers,
      invoices: [],
      parties: [],
      notes: [],
      payments: [],
    },
    { from, to },
  );
  const page = paged(rows);
  return {
    ...page,
    from,
    to,
    totals: entryTotals(rows),
    balances,
    rows: page.rows.map(({ id, date, debit, credit, cash, bank, lines }) => ({
      groupId: id,
      ...advanceLink(lines[0]),
      date,
      debit,
      credit,
      cash,
      bank,
      lines: lines.map(({ account, debit, credit }) => ({
        account,
        debit: String(debit),
        credit: String(credit),
      })),
    })),
  };
}

function report(companyId, books, name, args) {
  const { partyId, kind, status, offset = 0, limit = 20 } = args;
  check(books.company?.id === companyId);
  const base = {
    companyId,
    revision: amount(books.revision),
    unit: name === "aara_stock" ? "item units" : "INR paise",
  };
  if (partyId) check(books.parties.some((p) => p.id === partyId));
  const paged = (rows) => ({
    ...base,
    count: rows.length,
    rows: rows.slice(offset, offset + limit),
    nextOffset: offset + limit < rows.length ? offset + limit : null,
  });
  if (name === "aara_stock") return paged(stockRows(books, args));
  if (name === "aara_advances") return advanceReport(books, args, paged);
  if (name === "aara_day_book") return dayBook(books, args, paged);
  const rows = [];
  if (name === "aara_vouchers") {
    check(Array.isArray(books.vouchers));
    const allowed = allowedVoucherAccounts(books);
    for (const voucher of books.vouchers) {
      const row = voucherRow(voucher, allowed);
      if ((!kind || kind === row.kind) && (!status || status === row.status)) rows.push(row);
    }
    rows.sort((a, b) => b.date.localeCompare(a.date) || a.voucherId.localeCompare(b.voucherId));
    return paged(rows);
  }
  if (name === "aara_quotations") {
    check(Array.isArray(books.quotations));
    const asOf = today();
    for (const q of books.quotations) {
      check(q.company.id === companyId && quotationStates.includes(q.status));
      check(date(q.validUntil) >= date(q.date));
      const current = quotationStatus(q, asOf);
      if ((partyId && partyId !== q.partyId) || (status && status !== current)) continue;
      rows.push({
        quotationId: id(q.id),
        partyId: id(q.partyId),
        date: q.date,
        validUntil: q.validUntil,
        status: current,
        total: amount(q.total),
        ...(current === "converted" ? { invoiceId: id(q.invoiceId) } : {}),
      });
    }
    rows.sort(
      (a, b) =>
        a.validUntil.localeCompare(b.validUntil) || a.quotationId.localeCompare(b.quotationId),
    );
    return { ...paged(rows), asOf };
  }
  if (name === "aara_party_ledger") {
    const balances = { Receivables: 0, Payables: 0 };
    const advances = books.advances?.length ? advanceIndex(books, documentIndex(books)) : new Map();
    const applications = new Set();
    for (const p of books.postings) {
      if (p.partyId !== partyId || !["Receivables", "Payables"].includes(p.account)) continue;
      if (checkAdvanceLine(p, advances)) {
        check(!applications.has(p.groupId));
        applications.add(p.groupId);
      }
      const debit = amount(p.debit),
        credit = amount(p.credit);
      balances[p.account] += debit - credit;
      check(Number.isSafeInteger(balances[p.account]));
      rows.push({
        date: date(p.date),
        invoiceId: id(p.invoiceId),
        ...advanceLink(p),
        account: p.account,
        debit,
        credit,
      });
    }
    return { ...paged(rows), partyId, balances };
  }
  const empty = () => ({ count: 0, total: 0, paid: 0, open: 0 });
  const totals = { sale: empty(), purchase: empty() };
  for (const i of books.invoices) {
    if (!issued(i, companyId)) continue;
    const open = amount(amount(i.total) - amount(i.paid) - amount(i.credited ?? 0));
    const group = totals[i.kind];
    group.count++;
    group.total = amount(group.total + (i.total - (i.credited ?? 0)));
    group.paid = amount(group.paid + i.paid);
    group.open += open;
    if (
      name === "aara_outstanding" &&
      open &&
      (!kind || kind === i.kind) &&
      (!partyId || partyId === i.partyId)
    )
      rows.push({
        invoiceId: id(i.id),
        partyId: id(i.partyId),
        kind: i.kind,
        dueDate: date(i.dueDate),
        open,
      });
  }
  if (name === "aara_summary") return { ...base, ...totals };
  rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.invoiceId.localeCompare(b.invoiceId));
  return paged(rows);
}

export async function dispatch(msg, companyId, read = readBooks) {
  const error = (code, message) => ({ error: { code, message } });
  const params = msg.params ?? {};
  switch (msg.method) {
    case "initialize": {
      const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
      return {
        result: {
          protocolVersion: versions.includes(params.protocolVersion)
            ? params.protocolVersion
            : versions[0],
          capabilities: { tools: {} },
          serverInfo: { name: "aara-books", version: "1.3.0" },
        },
      };
    }
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools } };
    case "tools/call": {
      const tool = tools.find((t) => t.name === params.name);
      const args = params.arguments === undefined ? {} : params.arguments;
      if (
        !tool ||
        !valid(tool.inputSchema, args) ||
        (tool.name === "aara_day_book" && args.from > args.to)
      )
        return error(-32602, "Invalid tool or arguments");
      try {
        const data = report(id(companyId), await read(companyId), tool.name, args);
        const text = JSON.stringify(data, (_, value) =>
          typeof value === "bigint" ? value.toString() : value,
        );
        return { result: { content: [{ type: "text", text }] } };
      } catch {
        return {
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: "Cannot verify books. Check Raven, access settings, selected IDs and data limits.",
              },
            ],
          },
        };
      }
    }
    default:
      return error(-32601, "Method not found");
  }
}

async function serve(companyId) {
  let line = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    const parts = chunk.split("\n");
    parts[0] = line + parts[0];
    line = parts.pop();
    if (line.length > 65536) process.exit(1);
    for (const raw of parts) {
      if (raw.length > 65536) process.exit(1);
      let msg, reply;
      try {
        msg = JSON.parse(raw);
      } catch {
        reply = { error: { code: -32700, message: "Parse error" } };
      }
      if (!reply) {
        if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string")
          reply = { error: { code: -32600, message: "Invalid request" } };
        else if (msg.id === undefined) continue;
        else reply = await dispatch(msg, companyId);
      }
      const requestId =
        typeof msg?.id === "string" || Number.isSafeInteger(msg?.id) ? msg.id : null;
      if (!process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: requestId, ...reply }) + "\n"))
        await NodeEvents.once(process.stdout, "drain");
    }
  }
}
if (
  import.meta.main ??
  (process.argv[1] && NodePath.resolve(process.argv[1]) === import.meta.filename)
) {
  const companyId = process.env.AARA_COMPANY_ID;
  if (!companyId || !uuidPattern.test(companyId)) {
    console.error("Set AARA_COMPANY_ID to one lowercase company UUID.");
    process.exit(1);
  }
  try {
    ravenPort(process.env);
  } catch {
    console.error("Set RAVEN_PORT to a decimal port from 1 to 65535.");
    process.exit(1);
  }
  await serve(companyId);
}
