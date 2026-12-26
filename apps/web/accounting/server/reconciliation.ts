import * as NodeCrypto from "node:crypto";
import type { Books } from "../books.ts";
import {
  bankEntries,
  matchedPostingIds,
  matchTarget,
  statementError,
  statementKey,
  type Reconciliation,
  type ReconciliationCommand,
} from "../reconciliation.ts";
import { Problem } from "./ledger.ts";

export function applyReconciliation(
  books: Pick<Books, "company" | "payments" | "postings" | "reconciliations">,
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

  const bank = bankEntries(books);
  const used = matchedPostingIds(books.reconciliations);
  const saved = new Set(books.reconciliations.map(statementKey));
  const upsert = c.matches.map((input) => {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Problem("Invalid match.");
    const error = statementError(input);
    if (error) throw new Problem(error);
    const { postingId, postingIds, date, amount, description, reference } = input;
    const posting = bank.get(postingId);
    if (!posting) throw new Problem("Bank entry not found for this company.", 404);
    const target = matchTarget(posting);
    if (
      target.postingIds
        ? !Array.isArray(postingIds) ||
          postingIds.length !== target.postingIds.length ||
          target.postingIds.some((id, index) => postingIds[index] !== id)
        : postingIds !== undefined
    )
      throw new Problem("Match all allocations of one bank payment together.");
    if (posting.date !== date || posting.debit - posting.credit !== amount)
      throw new Problem("The Bank entry must have the same date, amount and direction.");
    const key = statementKey(input);
    const ids = target.postingIds ?? [postingId];
    if (ids.some((id) => used.has(id)) || saved.has(key))
      throw new Problem("This Bank entry or statement row is already matched.", 409);
    for (const id of ids) used.add(id);
    saved.add(key);
    return { id: NodeCrypto.randomUUID(), ...target, date, amount, description, reference };
  });
  return { upsert, remove: [] };
}
