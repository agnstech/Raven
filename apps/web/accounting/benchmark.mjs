// oxlint-disable t3code/no-global-process-runtime -- This standalone Node benchmark reports the machine it measures.
import * as NodeAssert from "node:assert/strict";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeZlib from "node:zlib";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";
import { mergeVoucher } from "./voucherResult.ts";
import { emptyDetails } from "./books.ts";
import { readBookPages } from "./bookPages.ts";
import { dayBookReport, entryTotals, filterDayBook } from "./dayBook.ts";
import { ledgerEntries, statementRows, trialBalance } from "./financialStatements.ts";
import { createApp } from "./server/http.ts";
import { Ledger } from "./server/ledger.ts";
import { applyVoucher } from "./server/vouchers.ts";

const count = 100_000;
// node benchmark.mjs --journal streams persisted rows without loading entire books.
const journalOnly = process.argv.includes("--journal");
const seeded = count - 100;
const batchSize = 1_000;
const period = { from: "2024-04-01", to: "2025-03-31" };

function command(i) {
  const income = i % 2 === 0;
  const amount = 100 + ((i * 7919) % 100_000);
  return {
    type: "postVoucher",
    voucher: {
      kind: income ? "journal" : "expense",
      date: new Date(Date.UTC(2024, 3, 1 + (i % 365))).toISOString().slice(0, 10),
      reference: "BENCH-" + i,
      memo: income ? "Synthetic income" : "Synthetic expense",
      lines: [
        { account: income ? "Bank" : "Expenses", debit: amount, credit: 0 },
        { account: income ? "Other income" : "Bank", debit: 0, credit: amount },
      ],
    },
  };
}

// Seed existing history in batches. Measure each subsequent save as a separate transaction.
function seed(file, initial) {
  const db = new NodeSqlite.DatabaseSync(file);
  const id = initial.company.id;
  try {
    const entry = db.prepare("INSERT INTO entries(company,collection,id,data) VALUES(?,?,?,?)");
    const audit = db.prepare(
      "INSERT INTO audit(request,digest,company,revision,action,target) VALUES(?,?,?,?,'postVoucher',?)",
    );
    const update = db.prepare("UPDATE companies SET revision=? WHERE id=?");
    for (let first = 1; first <= seeded; first += batchSize) {
      const end = Math.min(seeded + 1, first + batchSize);
      db.exec("BEGIN IMMEDIATE");
      for (let i = first; i < end; i++) {
        const { voucher, postings } = applyVoucher(initial, command(i));
        for (const line of postings) entry.run(id, "postings", line.id, JSON.stringify(line));
        entry.run(id, "vouchers", voucher.id, JSON.stringify(voucher));
        audit.run("seed-" + i, "0".repeat(64), id, initial.revision + i, voucher.id);
      }
      update.run(initial.revision + end - 1, id);
      db.exec("COMMIT");
    }
  } finally {
    db.close();
  }
}

function checkJournal(file, initial) {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  const id = initial.company.id;
  try {
    const entries = (collection) =>
      db
        .prepare("SELECT id,data FROM entries WHERE company=? AND collection=? ORDER BY rowid")
        .iterate(id, collection);
    const vouchers = entries("vouchers");
    const postings = entries("postings");
    const audit = db
      .prepare("SELECT revision,action,target FROM audit WHERE company=? ORDER BY revision")
      .iterate(id);
    NodeAssert.equal(audit.next().value.revision, initial.revision);
    let debit = 0;
    let credit = 0;
    for (let i = 1; i <= count; i++) {
      const expected = command(i).voucher;
      const row = vouchers.next().value;
      NodeAssert.ok(row, "Missing voucher " + i);
      NodeAssert.deepEqual(JSON.parse(row.data), { id: row.id, ...expected });
      const event = audit.next().value;
      NodeAssert.ok(event, "Missing audit event " + i);
      NodeAssert.equal(event.revision, initial.revision + i);
      NodeAssert.equal(event.action, "postVoucher");
      NodeAssert.equal(event.target, row.id);
      for (const line of expected.lines) {
        const stored = postings.next().value;
        NodeAssert.ok(stored, "Missing posting for voucher " + i);
        const posting = JSON.parse(stored.data);
        NodeAssert.equal(posting.id, stored.id);
        NodeAssert.equal(posting.voucherId, row.id);
        NodeAssert.equal(posting.groupId, row.id);
        NodeAssert.equal(posting.date, expected.date);
        NodeAssert.equal(posting.account, line.account);
        NodeAssert.equal(posting.debit, line.debit);
        NodeAssert.equal(posting.credit, line.credit);
        debit += posting.debit;
        credit += posting.credit;
      }
      NodeAssert.equal(debit, credit, "Unbalanced voucher " + i);
    }
    for (const rows of [vouchers, postings, audit]) NodeAssert.ok(rows.next().done);
    NodeAssert.equal(
      db.prepare("SELECT revision FROM companies WHERE id=?").get(id).revision,
      initial.revision + count,
    );
    NodeAssert.equal(debit, 5_009_950_000);
    console.log(count, "balanced vouchers,", count * 2, "postings,", debit, "paise per side");
  } finally {
    db.close();
  }
}

function measure(label, operation) {
  const start = performance.now();
  const result = operation();
  console.log(label, (performance.now() - start).toFixed(1), "ms");
  return result;
}

async function measureLegacyLoad(url) {
  const start = performance.now();
  const response = await new Promise((resolve, reject) => {
    NodeHttp.get(
      url,
      { headers: { "Accept-Encoding": "gzip", "X-Aara": "1" }, timeout: 25000 },
      resolve,
    ).on("error", reject);
  });
  NodeAssert.equal(response.statusCode, 200);
  NodeAssert.equal(response.headers["content-encoding"], "gzip");
  let compressed = 0;
  response.on("data", (chunk) => {
    compressed += chunk.length;
  });
  const chunks = [];
  for await (const chunk of response.pipe(NodeZlib.createGunzip())) chunks.push(chunk);
  console.log(
    "Streamed books over loopback HTTP including decompression",
    (performance.now() - start).toFixed(1),
    "ms,",
    compressed,
    "compressed bytes",
  );
  return measure("Parse streamed books", () => JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

async function measurePageLoad(url) {
  const start = performance.now();
  const response = await fetch(url, {
    headers: { "X-Aara": "1", "X-Raven-Result": "pages-v1" },
    signal: AbortSignal.timeout(25000),
  });
  NodeAssert.equal(response.status, 200);
  NodeAssert.match(response.headers.get("content-type"), /^application\/x-ndjson/);
  const loaded = await readBookPages(response);
  console.log(
    "Browser batches over loopback HTTP including parsing",
    (performance.now() - start).toFixed(1),
    "ms",
  );
  return loaded;
}

async function measureLoad(url, expected) {
  const loaded = process.argv.includes("--gzip")
    ? await measureLegacyLoad(url)
    : await measurePageLoad(url);
  NodeAssert.deepEqual(Object.keys(loaded).sort(), Object.keys(expected).sort());
  for (const key of Object.keys(expected)) {
    if (!Array.isArray(expected[key])) {
      NodeAssert.deepEqual(loaded[key], JSON.parse(JSON.stringify(expected[key])));
      continue;
    }
    NodeAssert.equal(loaded[key].length, expected[key].length);
    for (let i = 0; i < expected[key].length; i += batchSize)
      NodeAssert.ok(
        JSON.stringify(loaded[key].slice(i, i + batchSize)) ===
          JSON.stringify(expected[key].slice(i, i + batchSize)),
        key + " stream mismatch at " + i,
      );
  }
}

function reports(books) {
  NodeAssert.equal(books.vouchers.length, count);
  NodeAssert.equal(books.postings.length, count * 2);
  NodeAssert.equal(books.audit.length, count + 1);
  const lines = books.postings;
  const trial = measure("Trial balance", () => trialBalance(lines, period));
  const profit = measure("Profit and loss", () => statementRows(lines, period, "Profit & loss"));
  const sheet = measure("Balance sheet", () => statementRows(lines, period, "Balance sheet"));
  const bank = measure("Bank filter and running ledger", () =>
    ledgerEntries(
      lines.filter((line) => line.account === "Bank"),
      period,
    ),
  );
  NodeAssert.equal(bank.rows.length, count);
  NodeAssert.equal(bank.closing, trial.get("Bank").closing);
  NodeAssert.equal(profit.at(-1)[1], bank.closing);
  NodeAssert.equal(sheet.at(-1)[1], bank.closing);
  const day = measure("Day book", () => dayBookReport(books, period));
  NodeAssert.equal(day.rows.length, count);
  NodeAssert.equal(day.balances.Bank.closing, bank.closing);
  const totals = measure("Day book totals", () => entryTotals(day.rows));
  NodeAssert.equal(totals.imbalances, 0);
  NodeAssert.equal(totals.debit, totals.credit);
  // The multiplier is coprime to 100,000, so each amount in [100, 100099] occurs once.
  NodeAssert.equal(totals.debit, 5_009_950_000n);
  const matches = measure("Day book text search", () =>
    filterDayBook(day.rows, "bench-100000", "", ""),
  );
  NodeAssert.equal(matches.length, 1);
  const cache = new WeakMap();
  measure("First cached day book search", () => filterDayBook(day.rows, "bench-1", "", "", cache));
  const repeated = measure("Follow-up day book search", () =>
    filterDayBook(day.rows, "bench-100000", "", "", cache),
  );
  NodeAssert.deepEqual(repeated, matches);
  console.log(
    count,
    "balanced vouchers,",
    lines.length,
    "postings,",
    totals.debit,
    "paise per side",
  );
}

async function run(file) {
  const start = performance.now();
  console.log(
    process.version,
    "SQLite",
    process.versions.sqlite,
    NodeOS.platform(),
    NodeOS.release(),
    NodeOS.arch(),
    NodeOS.cpus()[0].model,
  );
  const ledger = new Ledger(file);
  const server = createApp(ledger);
  try {
    const initial = ledger.execute({
      companyId: null,
      revision: 0,
      requestId: "create",
      command: {
        type: "createCompany",
        details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Synthetic" },
        prefix: "INV",
      },
    });
    const companyId = initial.company.id;
    measure("Seed " + seeded + " vouchers in SQLite batches of up to " + batchSize, () =>
      seed(file, initial),
    );
    let client = journalOnly
      ? { revision: initial.revision + seeded }
      : measure("Load seeded company", () => ledger.read(companyId));
    server.listen(0, "127.0.0.1");
    await NodeEvents.once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}/api/command`;
    const saves = [],
      merges = [];
    let largest = 0;
    for (let i = seeded + 1; i <= count; i++) {
      const input = {
        companyId,
        revision: client.revision,
        requestId: "post-" + i,
        command: command(i),
      };
      const before = performance.now();
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Aara": "1",
          "X-Raven-Result": "changes-v1",
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(5000),
      });
      const json = await response.text();
      NodeAssert.equal(response.status, 200);
      saves.push(performance.now() - before);
      largest = Math.max(largest, Buffer.byteLength(json));
      const received = performance.now();
      const result = JSON.parse(json);
      client = journalOnly ? { revision: result.revision } : mergeVoucher(client, result);
      merges.push(performance.now() - received);
    }
    for (const [label, times] of [
      ["Commit and receive over loopback HTTP", saves],
      [journalOnly ? "Parse and advance revision" : "Parse and merge", merges],
    ]) {
      times.sort((a, b) => a - b);
      console.log(
        label,
        times.length,
        "operations, median",
        times[49].toFixed(2),
        "ms, p95",
        times[94].toFixed(2),
        "ms",
      );
    }
    NodeAssert.ok(largest < 4096);
    console.log("Largest uncompressed voucher JSON", largest, "bytes");
    if (journalOnly) {
      measure("Stream and verify persisted journal and audit", () => checkJournal(file, initial));
      return;
    }
    const books = measure("Ledger.read full company (warm)", () => ledger.read(companyId));
    NodeAssert.equal(books.revision, initial.revision + count);
    for (const key of ["audit", "companies", "postings", "vouchers"]) {
      NodeAssert.equal(client[key].length, books[key].length);
      // SQLite rows have null prototypes. Compare their wire representation in bounded batches.
      for (let i = 0; i < books[key].length; i += batchSize)
        NodeAssert.ok(
          JSON.stringify(client[key].slice(i, i + batchSize)) ===
            JSON.stringify(books[key].slice(i, i + batchSize)),
          key + " mismatch at batch " + i,
        );
    }
    client = undefined;
    const bytes = measure("Full JSON stringify and UTF-8 byte count", () =>
      Buffer.byteLength(JSON.stringify(books)),
    );
    console.log("Uncompressed books JSON", bytes, "bytes");
    reports(books);
    await measureLoad(new URL("/api/books?companyId=" + companyId, url), books);
  } finally {
    if (server.listening) {
      const closed = NodeEvents.once(server, "close");
      server.close();
      await closed;
    }
    ledger.close();
    console.log("Run including setup and checks", (performance.now() - start).toFixed(1), "ms");
    console.log("Process peak RSS", (process.resourceUsage().maxRSS / 1024).toFixed(1), "MiB");
  }
}

if (NodeWorkerThreads.isMainThread) {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raven-benchmark-"));
  // Supervise synchronous SQLite and report work from a separate event loop.
  const worker = new NodeWorkerThreads.Worker(new URL(import.meta.url), {
    argv: process.argv.slice(2),
    workerData: NodePath.join(directory, "synthetic.sqlite"),
    resourceLimits: { maxOldGenerationSizeMb: journalOnly ? 128 : 768 },
  });
  const start = performance.now();
  const rssLimit = journalOnly ? 384 : 1200;
  const watchdog = setInterval(() => {
    if (performance.now() - start > 80_000 || process.memoryUsage.rss() > rssLimit * 1024 ** 2) {
      console.error("Benchmark stopped at the 80 s or " + rssLimit + " MiB RSS safety threshold.");
      clearInterval(watchdog);
      void worker.terminate();
    }
  }, 100);
  try {
    process.exitCode = await new Promise((resolve, reject) => {
      worker.once("exit", resolve);
      worker.once("error", reject);
    });
  } finally {
    clearInterval(watchdog);
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
} else {
  await run(NodeWorkerThreads.workerData);
}
