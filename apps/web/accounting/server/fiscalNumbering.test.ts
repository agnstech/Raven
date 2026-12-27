import * as NodeCrypto from "node:crypto";
import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { Ledger } from "./ledger.ts";

function setup(t: import("node:test").TestContext, prefix = "INV") {
  const db = new Ledger(":memory:");
  t.after(() => db.close());
  let books: Books | undefined;
  function save(command: Command): Books {
    return (books = db.execute({
      companyId: books?.company?.id ?? null,
      revision: books?.revision ?? 0,
      requestId: NodeCrypto.randomUUID(),
      command,
    }));
  }
  const details = { ...emptyDetails, name: "Sample", taxId: "29ACGPI2251K1ZJ" };
  save({ type: "createCompany", details, prefix });
  const partyId = save({
    type: "saveParty",
    party: { ...emptyDetails, name: "Contact", role: "both" },
  }).parties[0]!.id;
  function update(resetNumbersByFY: boolean, prefix = "INV") {
    return save({ type: "updateCompany", details, prefix, resetNumbersByFY });
  }
  function issue(date: string, kind: "sale" | "purchase" = "sale", issue = true) {
    return save({
      type: "saveInvoice",
      issue,
      invoice: {
        kind,
        partyId,
        date,
        dueDate: date,
        reference: "",
        notes: "",
        taxMode: "local",
        placeOfSupply: "Delhi",
        shipTo: "Office",
        items: [{ description: "Part", quantity: 1, rate: 100, taxBps: 0 }],
      },
    }).invoices.at(-1)!;
  }
  return { save, update, issue };
}
NodeTest.test(
  "annual series use document date, count voids and survive prefix and mode changes",
  (t) => {
    const { save, update, issue } = setup(t);
    const march = "2025-03-31",
      april = "2025-04-01";
    NodeAssert.equal(issue(march).number, "INV-00001");
    update(true);
    NodeAssert.equal(issue(march, "sale", false).number, "");
    const first = issue(march);
    NodeAssert.equal(first.number, "INV-2425-00001");
    save({ type: "voidInvoice", id: first.id });
    NodeAssert.equal(issue(april).number, "INV-2526-00001");
    NodeAssert.equal(issue(march, "purchase").number, "INV-PUR-2425-00001");
    NodeAssert.equal(issue(april, "purchase").number, "INV-PUR-2526-00001");
    update(true, "NEW");
    NodeAssert.equal(issue(march).number, "NEW-2425-00002");
    update(false);
    NodeAssert.equal(issue(april).number, "INV-00005");
    update(true);
    NodeAssert.equal(issue(april).number, "INV-2526-00002");
  },
);
NodeTest.test("annual numbering rejects invalid options and rolls back legacy collisions", (t) => {
  const { issue, update } = setup(t, "INV-2526");
  NodeAssert.equal(issue("2025-04-01").number, "INV-2526-00001");
  NodeAssert.throws(() => update(true, "TOOLONG"), /prefix/);
  NodeAssert.throws(() => update("yes" as unknown as boolean), /option/);
  update(true);
  NodeAssert.throws(() => issue("2025-04-01"), /already in use/);
  update(true, "NEW");
  NodeAssert.equal(issue("2025-04-01").number, "NEW-2526-00001");
});
