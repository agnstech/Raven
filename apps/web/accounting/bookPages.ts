import type { Books } from "./books.ts";

// The first line is an empty snapshot. Numbered batches append in SQLite order.
// The final line commits the transfer only after every collection has arrived.
export async function readBookPages(response: Response): Promise<Books> {
  const invalid = new Error("Incomplete or invalid book transfer.");
  if (!response.body) throw invalid;
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let books: Books | undefined;
  let sequence = 0;
  let complete = false;
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let start = 0;
      for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n", start)) {
        if (complete) throw invalid;
        const page = JSON.parse(pending.slice(start, end));
        start = end + 1;
        if (!books) {
          if (
            !Number.isSafeInteger(page?.revision) ||
            !Array.isArray(page.companies) ||
            !Array.isArray(page.audit)
          )
            throw invalid;
          books = page;
          continue;
        }
        if (!Array.isArray(page) || page.length !== 3 || page[0] !== sequence++) throw invalid;
        const [, name, rows] = page;
        if (name === "end") {
          if (rows !== books.revision) throw invalid;
          complete = true;
          continue;
        }
        if (!Array.isArray(rows) || rows.length > 1024 || typeof name !== "string") throw invalid;
        if (name === "logos") {
          const logos = (books.logos ??= {});
          for (const { key, src } of rows) {
            if (typeof key !== "string" || !key.startsWith("logo-") || typeof src !== "string")
              throw invalid;
            logos[key] = src;
          }
        } else {
          if (name === "companies" || !Object.hasOwn(books, name)) throw invalid;
          const collection = books[name as keyof Books];
          if (!Array.isArray(collection)) throw invalid;
          collection.push(...rows);
        }
      }
      pending = pending.slice(start);
      if (done) break;
    }
    if (!books || !complete || pending) throw invalid;
    return books;
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
