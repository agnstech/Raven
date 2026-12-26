import type { AuditEvent, Books, Company } from "./books.ts";

export type Collection = Exclude<
  keyof Books,
  "companies" | "company" | "logos" | "revision" | "audit"
>;
export type Entry = NonNullable<Books[Collection]>[number];
export type Edit = { collection: Collection; id: string; value: Entry | null };
export type Changes = {
  kind: "changes-v1";
  companyId: string;
  companies: Books["companies"];
  profile?: Company;
  logos?: Record<string, string>;
  event: AuditEvent;
  edits: Edit[];
};

export function mergeChanges(books: Books, changes: Changes): Books {
  const { companyId, companies, profile, event, edits, logos } = changes;
  if (
    companyId !== books.company?.id ||
    event.revision !== books.revision + 1 ||
    (profile && profile.id !== companyId)
  )
    throw new Error("These changes belong to another company or revision. Refresh your books.");
  const next = {
    ...books,
    company: profile ?? books.company,
    companies,
    revision: event.revision,
    audit: books.audit.concat(event),
    ...(logos && { logos: { ...books.logos, ...logos } }),
  };
  const grouped = new Map<Collection, Map<string, Entry | null>>();
  for (const { collection, id, value } of edits) {
    if (!Array.isArray(books[collection]) || (value && value.id !== id))
      throw new Error("Invalid record update. Refresh your books.");
    let batch = grouped.get(collection);
    if (!batch) grouped.set(collection, (batch = new Map()));
    batch.set(id, value);
  }
  for (const [collection, batch] of grouped) {
    const rows: Entry[] = [];
    for (const row of books[collection] ?? []) {
      const updated = batch.get(row.id);
      if (updated !== null) rows.push(updated ?? row);
      if (updated !== undefined) batch.delete(row.id);
    }
    for (const entry of batch.values()) {
      if (entry === null) throw new Error("Missing record. Refresh your books.");
      rows.push(entry);
    }
    Object.assign(next, { [collection]: rows });
  }
  return next;
}
