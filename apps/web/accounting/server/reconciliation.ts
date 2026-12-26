import * as NodeCrypto from "node:crypto";
import type { Books } from "../books.ts";
import {
  statementError,
  statementKey,
  type Reconciliation,
  type ReconciliationCommand,
} from "../reconciliation.ts";
import { Problem } from "./ledger.ts";

export function applyReconciliation(
  books: Books,
  c: ReconciliationCommand,
): { upsert: Reconciliation[]; remove: string[] } {
  if (!books.company) throw new Problem("Choose a company.");
  if (c.type === "unreconcileBank") {
    if (!books.reconciliations.some((r) => r.id === c.id))
      throw new Problem("Match not found for this company.", 404);
    return { upsert: [], remove: [c.id] };
  }
  if (
    c.type !== "reconcileBank" ||
    !Array.isArray(c.matches) ||
    !c.matches.length ||
    c.matches.length > 100
  )
    throw new Problem("Confirm between 1 and 100 matches at once.");

  const bank = new Map(books.postings.filter((p) => p.account === "Bank").map((p) => [p.id, p]));
  const used = new Set(books.reconciliations.map((r) => r.postingId));
  const saved = new Set(books.reconciliations.map(statementKey));
  const upsert = c.matches.map((input) => {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Problem("Invalid match.");
    const error = statementError(input);
    if (error) throw new Problem(error);
    const { postingId, date, amount, description, reference } = input;
    const posting = bank.get(postingId);
    if (!posting) throw new Problem("Bank entry not found for this company.", 404);
    if (posting.date !== date || posting.debit - posting.credit !== amount)
      throw new Problem("The Bank entry must have the same date, amount and direction.");
    const key = statementKey(input);
    if (used.has(postingId) || saved.has(key))
      throw new Problem("This Bank entry or statement row is already matched.", 409);
    used.add(postingId);
    saved.add(key);
    return { id: NodeCrypto.randomUUID(), postingId, date, amount, description, reference };
  });
  return { upsert, remove: [] };
}
