import * as NodeCrypto from "node:crypto";
import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { emptyDetails, type Books, type Command } from "../books.ts";
import { mainQuantity, stockBalances } from "../inventory.ts";
import { Ledger } from "./ledger.ts";

NodeTest.test(
  "warehouse movements preserve total units and postings and validate tracking",
  (t) => {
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
    save({
      type: "createCompany",
      details: { ...emptyDetails, taxId: "29ACGPI2251K1ZJ", name: "Sample" },
      prefix: "INV",
    });
    const item = {
      sku: "A",
      name: "Example",
      unit: "piece",
      openingQty: 5,
      reorderLevel: 1,
      rate: 100,
      taxBps: 0,
    };
    const itemId = save({ type: "saveStockItem", item }).stockItems[0]!.id;
    const destination = save({ type: "saveWarehouse", name: "West" }).warehouses![0]!.id;
    NodeAssert.throws(() => save({ type: "saveWarehouse", name: "WEST" }), /unique/);
    const move = {
      type: "transferStock",
      itemId,
      source: "main",
      destination,
      quantity: 1,
      batch: "B",
      serial: "S",
      expiry: "2028-02-29",
      release: false,
    } as const;
    NodeAssert.throws(() => save({ ...move, expiry: "2027-02-29" }), /expiry/);
    NodeAssert.throws(() => save({ ...move, quantity: 6 }), /available/);
    NodeAssert.throws(() => save({ ...move, destination: "missing" }), /warehouse/);
    const moved = save(move);
    NodeAssert.equal(mainQuantity(stockBalances(moved).get(itemId)!), 4n);
    NodeAssert.match(moved.audit.at(-1)!.detail!, /West/);
    NodeAssert.throws(() => save({ ...move, serial: "s" }), /serial/);
    const source = save({ type: "saveStockItem", id: itemId, item }).stockItems[0]!.lots![0]!.id;
    const back = save({ ...move, source, destination: "main" });
    const released = save({
      ...move,
      source: back.stockItems[0]!.lots![0]!.id,
      destination: "main",
      release: true,
      batch: "",
      serial: "",
      expiry: "",
    });
    NodeAssert.equal(mainQuantity(stockBalances(released).get(itemId)!), 5n);
    for (const snapshot of [moved, back, released]) {
      NodeAssert.equal(stockBalances(snapshot).get(itemId)!.onHand, 5n);
      NodeAssert.equal(snapshot.postings.length, 0);
    }
  },
);
