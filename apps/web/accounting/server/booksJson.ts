import type * as NodeSqlite from "node:sqlite";
import type { Books } from "../books.ts";

// Page by rowid in insertion order. No read transaction stays open across socket writes.
export function* booksJson(db: NodeSqlite.DatabaseSync, header: Books, paged = false) {
  const { company, companies, revision, ...collections } = header;
  let sequence = 0;
  if (paged) yield JSON.stringify(header) + "\n";
  if (!company) {
    yield paged ? JSON.stringify([sequence, "end", revision]) + "\n" : JSON.stringify(header);
    return;
  }
  const id = company.id;
  const current = db.prepare("SELECT revision FROM companies WHERE id=?");
  const rows = db.prepare(`
    SELECT max(cursor) AS cursor, group_concat(data) AS data FROM (
      SELECT rowid AS cursor,data FROM entries
      WHERE company=? AND collection=? AND rowid>? ORDER BY rowid LIMIT ?
    )`);
  const events = db.prepare(`
    SELECT max(revision) AS cursor, group_concat(data) AS data FROM (
      SELECT revision,json_object('revision',revision,'action',action,'target',target,'detail',detail,
        'created',strftime('%Y-%m-%dT%H:%M:%SZ',created)) AS data
      FROM audit WHERE company=? AND revision>? ORDER BY revision LIMIT 1024
    )`);
  if (!paged) yield JSON.stringify({ companies, company, revision }).slice(0, -1);
  for (const name of [...Object.keys(collections), "logos"]) {
    let cursor = 0;
    let first = true;
    const logos = name === "logos";
    // Keep a batch of long documents much smaller than a batch of individual postings.
    const limit = logos
      ? 8
      : ["invoices", "orders", "quotations", "notes"].includes(name)
        ? 32
        : 1024;
    while (true) {
      if (current.get(id)?.revision !== revision)
        throw new Error("The company changed during loading.");
      const part = name === "audit" ? events.get(id, cursor) : rows.get(id, name, cursor, limit);
      if (!part || part.cursor === null) break;
      cursor = Number(part.cursor);
      let data = String(part.data);
      if (paged) {
        // Raw line breaks in pretty-printed JSON can only occur between tokens.
        yield `[${sequence++},"${name}",[${data.replaceAll("\n", " ")}]]\n`;
        continue;
      }
      if (logos) {
        const records: { key: string; src: string }[] = JSON.parse("[" + data + "]");
        data = records
          .map(({ key, src }) => JSON.stringify(key) + ":" + JSON.stringify(src))
          .join(",");
      }
      yield (first ? ',"' + name + '":' + (logos ? "{" : "[") : ",") + data;
      first = false;
    }
    if (paged) continue;
    if (!first) yield logos ? "}" : "]";
    else if (!logos) yield ',"' + name + '":[]';
  }
  yield paged ? JSON.stringify([sequence, "end", revision]) + "\n" : "}";
}
