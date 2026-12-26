import type * as NodeSqlite from "node:sqlite";
import type { Books } from "../books.ts";

// Page by rowid in insertion order. No read transaction stays open across socket writes.
export function* booksJson(db: NodeSqlite.DatabaseSync, header: Books) {
  const { company, companies, revision, ...collections } = header;
  if (!company) {
    yield JSON.stringify(header);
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
  yield JSON.stringify({ companies, company, revision }).slice(0, -1);
  for (const name of [...Object.keys(collections), "logos"]) {
    let cursor = 0;
    let first = true;
    const logos = name === "logos";
    while (true) {
      if (current.get(id)?.revision !== revision)
        throw new Error("The company changed during loading.");
      const part =
        name === "audit" ? events.get(id, cursor) : rows.get(id, name, cursor, logos ? 8 : 1024);
      if (!part || part.cursor === null) break;
      let data = String(part.data);
      if (logos) {
        const records: { key: string; src: string }[] = JSON.parse("[" + data + "]");
        data = records
          .map(({ key, src }) => JSON.stringify(key) + ":" + JSON.stringify(src))
          .join(",");
      }
      yield (first ? ',"' + name + '":' + (logos ? "{" : "[") : ",") + data;
      cursor = Number(part.cursor);
      first = false;
    }
    if (!first) yield logos ? "}" : "]";
    else if (!logos) yield ',"' + name + '":[]';
  }
  yield "}";
}
