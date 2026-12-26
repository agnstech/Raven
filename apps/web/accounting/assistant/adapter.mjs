import * as NodePath from "node:path";
import * as NodeHttp from "node:http";
import * as NodeEvents from "node:events";

const uuid = { type: "string", pattern: "^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$" };
const page = {
  offset: { type: "integer", minimum: 0, maximum: 1000000 },
  limit: { type: "integer", minimum: 1, maximum: 50 },
};
const tools = [
  [
    "aara_summary",
    "Issued sales and purchases including tax, paid and open amounts in INR paise.",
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
    "aara_party_ledger",
    "Receivables and Payables postings for one party in insertion order, debit minus credit balances across all rows. Default 20 rows.",
    { ...page, partyId: uuid },
    ["partyId"],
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
  check(typeof value === "string" && new RegExp(uuid.pattern).test(value));
  return value;
}
function date(value) {
  check(
    typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      new Date(value).toISOString().slice(0, 10) === value,
  );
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
      if (field === uuid) return typeof v === "string" && new RegExp(uuid.pattern).test(v);
      if (field.enum) return field.enum.includes(v);
      return Number.isInteger(v) && v >= field.minimum && v <= field.maximum;
    })
  );
}

export async function readBooks(companyId, request = NodeHttp.get) {
  const req = request("http://127.0.0.1:43771/api/books?companyId=" + id(companyId), {
    headers: { "X-Aara": "1" },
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

function report(companyId, books, name, { partyId, kind, offset = 0, limit = 20 }) {
  check(books.company?.id === companyId);
  const base = { companyId, revision: amount(books.revision), unit: "INR paise" };
  if (partyId) check(books.parties.some((p) => p.id === partyId));
  const rows = [];
  const paged = () => ({
    ...base,
    count: rows.length,
    rows: rows.slice(offset, offset + limit),
    nextOffset: offset + limit < rows.length ? offset + limit : null,
  });
  if (name === "aara_party_ledger") {
    const balances = { Receivables: 0, Payables: 0 };
    for (const p of books.postings) {
      if (p.partyId !== partyId || !["Receivables", "Payables"].includes(p.account)) continue;
      const debit = amount(p.debit),
        credit = amount(p.credit);
      balances[p.account] += debit - credit;
      check(Number.isSafeInteger(balances[p.account]));
      rows.push({
        date: date(p.date),
        invoiceId: id(p.invoiceId),
        account: p.account,
        debit,
        credit,
      });
    }
    return { ...paged(), partyId, balances };
  }
  const empty = () => ({ count: 0, total: 0, paid: 0, open: 0 });
  const totals = { sale: empty(), purchase: empty() };
  for (const i of books.invoices) {
    check(i.company.id === companyId && ["issued", "draft", "void"].includes(i.status));
    if (i.status !== "issued") continue;
    check(["sale", "purchase"].includes(i.kind));
    const open = amount(amount(i.total) - amount(i.paid));
    const group = totals[i.kind];
    group.count++;
    group.total = amount(group.total + i.total);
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
  return paged();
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
          serverInfo: { name: "aara-books", version: "1.0.0" },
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
      if (!tool || !valid(tool.inputSchema, args))
        return error(-32602, "Invalid tool or arguments");
      try {
        const data = report(id(companyId), await read(companyId), tool.name, args);
        return { result: { content: [{ type: "text", text: JSON.stringify(data) }] } };
      } catch {
        return {
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: "Cannot verify books. Check server, company, party and data limits.",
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
  if (!companyId || !new RegExp(uuid.pattern).test(companyId)) {
    console.error("Set AARA_COMPANY_ID to one lowercase company UUID.");
    process.exit(1);
  }
  await serve(companyId);
}
