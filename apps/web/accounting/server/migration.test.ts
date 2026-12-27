import { mergeChanges } from "../changes.ts";
import * as NodeCrypto from "node:crypto";
import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { stockHeader, duesHeader, openingRegister } from "../migration.ts";
import { Ledger } from "./ledger.ts";

NodeTest.test(
  "migration posts only opening controls, handles partial settlement and rejects duplicates atomically",
  (t) => {
    const ledger = new Ledger(":memory:");
    t.after(() => ledger.close());
    let books: Books | undefined;
    function save(command: Command) {
      books = ledger.execute({
        companyId: books?.company?.id ?? null,
        revision: books?.revision ?? 0,
        requestId: NodeCrypto.randomUUID(),
        command,
      });
      return books;
    }
    save({
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Test Shop" },
      prefix: "INV",
    });
    save({ type: "saveParty", party: { ...emptyDetails, name: "Test Co", role: "both" } });
    const date = "2024-04-01";
    function load(csv: string) {
      return save({ type: "importMigration", action: "import", date, csv });
    }
    const stock = stockHeader + "\nSKU,Paper,Box,,4,10.25,25,18";
    const first = load(stock);
    NodeAssert.equal(first.stockItems[0]?.openingUnitCost, 1025);
    NodeAssert.equal(first.postings.length, 0);
    NodeAssert.throws(() => load(stock), /Duplicate SKU/);
    const csv =
      duesHeader +
      "\ncustomer,Test Co,A,2024-01-01,2024-02-01,100.05\nsupplier,Test Co,B,2024-01-02,2024-03-01,55";
    NodeAssert.throws(
      () => load(csv + "\ncustomer,Test Co,a,2024-01-01,2024-02-01,20"),
      /Duplicate/,
    );
    NodeAssert.deepEqual(ledger.read(first.company!.id), first);
    const request = {
      companyId: first.company!.id,
      revision: first.revision,
      requestId: NodeCrypto.randomUUID(),
      command: { type: "importMigration", action: "import", date, csv },
    };
    const changes = ledger.execute(request, "changes-v1");
    NodeAssert.ok("kind" in changes && changes.kind === "changes-v1");
    const next = mergeChanges(first, changes);
    NodeAssert.deepEqual(ledger.execute(request), next);
    books = next;
    NodeAssert.equal(next.invoices.length, 0);
    NodeAssert.deepEqual(
      next.postings.map((p) => [p.account, p.debit, p.credit]),
      [
        ["Receivables", 10005, 0],
        ["Opening equity", 0, 10005],
        ["Payables", 0, 5500],
        ["Opening equity", 5500, 0],
      ],
    );
    NodeAssert.throws(() => load(csv), /Duplicate/);
    const [ar, ap] = openingRegister(next.postings);
    function settle(id: string, amount: string) {
      return save({
        type: "importMigration",
        action: "settle",
        id,
        amount,
        date,
        reference: "Ref",
        account: "Bank",
      });
    }
    NodeAssert.equal(openingRegister(settle(ar!.id, "50").postings)[0]?.left, 5005);
    NodeAssert.throws(() => settle(ar!.id, "50"), /already used/);
    NodeAssert.throws(() => settle(ap!.id, "56"), /outstanding/);
    NodeAssert.equal(openingRegister(settle(ap!.id, "55").postings)[1]?.left, 0);
  },
);
