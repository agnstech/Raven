import type { Books } from "../books.ts";

export interface Workspace {
  read(companyId: string | null): Books;
  revision(companyId: string): number | undefined;
  execute(command: unknown): Books;
  backup(path: string): Promise<void>;
  protectedBackup(passphrase: unknown): Promise<Buffer>;
}
