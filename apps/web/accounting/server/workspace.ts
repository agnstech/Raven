// oxlint-disable effecttsgo/node-builtin-import -- The standalone server uses a process-scoped SQLite file lock.
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import type { Books } from "../books.ts";
import type { Changes } from "../changes.ts";
import type { Member } from "../members.ts";
import type { VoucherResult } from "../voucherResult.ts";

export interface Workspace {
  read(companyId: string | null): Books;
  readJson(companyId: string | null, paged?: boolean, member?: Member): Iterable<string>;
  revision(companyId: string): number | undefined;
  execute(
    command: unknown,
    compact: boolean | "changes-v1",
    member?: Member,
  ): Books | VoucherResult | Changes;
  backup(path: string): Promise<void>;
  protectedBackup(passphrase: unknown): Promise<Buffer>;
}

// Sessions and lockouts are process-local. A second server on a different port
// must not serve the same directory with an independent set of sessions.
export function claimWorkspace(directory: string) {
  const guard = new NodeSqlite.DatabaseSync(NodePath.join(directory, "server.lock.sqlite"));
  try {
    guard.exec("BEGIN EXCLUSIVE");
    return guard;
  } catch (cause) {
    guard.close();
    throw new Error(
      "Cannot lock the Raven data folder. Check whether another server is using it.",
      { cause },
    );
  }
}
