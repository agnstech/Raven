// oxlint-disable effecttsgo/node-builtin-import -- Raven runs directly under Node.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { restore, inspectSnapshot } from "./backup.ts";
import { decryptBackup, encryptSnapshot, validatePassphrase } from "./backupCipher.ts";
import { Problem, type Ledger } from "./ledger.ts";
export { decryptBackup };

const active = new WeakSet<Ledger>();
export const verificationLimit = 64 * 1024 * 1024;

export async function createProtectedBackup(ledger: Ledger, passphrase: unknown): Promise<Buffer> {
  validatePassphrase(passphrase);
  if (active.has(ledger)) throw new Problem("An encrypted backup is already in progress.", 409);
  active.add(ledger);
  try {
    return await encryptSnapshot(passphrase, () => ledger.snapshotBytes());
  } finally {
    active.delete(ledger);
  }
}

async function withVerifiedBackup<T>(
  backup: Buffer,
  passphrase: string,
  use: (data: Buffer, counts: ReturnType<typeof inspectSnapshot>) => T | Promise<T>,
) {
  if (backup.length > verificationLimit) throw new Problem("Choose a backup up to 64 MiB.", 413);
  const data = await decryptBackup(backup, passphrase).catch(() => {
    throw new Problem("Check the backup file and passphrase. Raven could not decrypt this file.");
  });
  try {
    return await use(data, inspectSnapshot(data));
  } finally {
    data.fill(0);
  }
}

export function verifyProtectedBackup(backup: Buffer, passphrase: string) {
  return withVerifiedBackup(backup, passphrase, (_data, counts) => counts);
}

export async function restoreWorkspace(
  backup: Buffer,
  passphrase: string,
  workspaceDirectory: string,
  requireOwner: () => void,
) {
  requireOwner();
  if (!NodePath.isAbsolute(workspaceDirectory))
    throw new Problem("Recovery requires an absolute workspace folder.", 503);
  return withVerifiedBackup(backup, passphrase, async (data, { companies, auditEntries }) => {
    try {
      const live = await NodeFSP.realpath(workspaceDirectory);
      const parent = NodePath.dirname(live);
      if (parent === live || !(await NodeFSP.stat(live)).isDirectory())
        throw new Problem("This workspace has no suitable parent folder for recovery.", 503);

      requireOwner();
      const stage = await NodeFSP.mkdtemp(NodePath.join(parent, ".raven-recovery-"));
      try {
        const snapshot = NodePath.join(stage, "snapshot.sqlite");
        await NodeFSP.writeFile(snapshot, data, { flag: "wx", mode: 0o600 });
        const verified = NodePath.join(stage, "verified");
        await restore(snapshot, verified);
        // No asynchronous gap between the final owner check and exclusive publication.
        requireOwner();
        const directory = NodeFS.mkdtempSync(NodePath.join(parent, "Raven-restored-"));
        try {
          NodeFS.linkSync(
            NodePath.join(verified, "books.sqlite"),
            NodePath.join(directory, "books.sqlite"),
          );
        } catch (error) {
          NodeFS.rmdirSync(directory);
          throw error;
        }
        return { directory, companies, audit: auditEntries };
      } finally {
        await NodeFSP.rm(stage, { recursive: true, force: true });
      }
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem(
        "Could not complete recovery. Check free space, write access and hard link support in the parent folder.",
        500,
      );
    }
  });
}
