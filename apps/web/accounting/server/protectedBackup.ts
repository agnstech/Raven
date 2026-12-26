// oxlint-disable effecttsgo/node-builtin-import -- Raven runs directly under Node.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { restore, validateSnapshot } from "./backup.ts";
import { Problem, type Ledger } from "./ledger.ts";

// Version 1 fixes the scrypt parameters and authenticates the entire header.
const version = Buffer.from("RAVEN\x00\x01");
const saltLength = 16;
const nonceLength = 12;
const headerLength = version.length + saltLength + nonceLength;
const authTagLength = 16;
const active = new WeakSet<Ledger>();
export const verificationLimit = 64 * 1024 * 1024;

function validate(passphrase: unknown): asserts passphrase is string {
  if (
    typeof passphrase !== "string" ||
    passphrase.length > 512 ||
    Array.from(passphrase).length > 256 ||
    Array.from(passphrase.trim()).length < 12 ||
    /[\p{Cc}\p{Cs}]/u.test(passphrase)
  )
    throw new Problem("Use a passphrase of 12 to 256 printable characters.");
}

function deriveKey(passphrase: string, salt: Buffer) {
  const options = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
  return new Promise<Buffer>((resolve, reject) => {
    NodeCrypto.scrypt(passphrase, salt, 32, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

async function snapshot(ledger: Ledger) {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "raven-export-"));
  try {
    const file = NodePath.join(directory, "books.sqlite");
    await ledger.backup(file);
    return await NodeFSP.readFile(file);
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
}

export async function createProtectedBackup(ledger: Ledger, passphrase: unknown): Promise<Buffer> {
  validate(passphrase);
  if (active.has(ledger)) throw new Problem("An encrypted backup is already in progress.", 409);
  active.add(ledger);
  let key: Buffer | undefined;
  let data: Buffer | undefined;
  try {
    const salt = NodeCrypto.randomBytes(saltLength);
    const nonce = NodeCrypto.randomBytes(nonceLength);
    const header = Buffer.concat([version, salt, nonce]);
    key = await deriveKey(passphrase, salt);
    const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, nonce, { authTagLength });
    cipher.setAAD(header);
    data = await snapshot(ledger);
    return Buffer.concat([header, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  } finally {
    key?.fill(0);
    data?.fill(0);
    active.delete(ledger);
  }
}

function inspectSnapshot(data: Buffer) {
  const wal = data[18] === 2 && data[19] === 2;
  try {
    const db = new NodeSqlite.DatabaseSync(":memory:");
    try {
      // Node 24.22 supports deserialize but the fork's older Node declarations omit it.
      if (!("deserialize" in db) || typeof db.deserialize !== "function")
        throw new Problem("Verification requires Node.js 24.22 or newer.", 503);
      // SQLite only accepts rollback mode for in-memory images. Standalone WAL
      // snapshots already contain every committed page, with no external journal.
      if (wal) data[18] = data[19] = 1;
      db.deserialize(data);
      db.exec("PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
      validateSnapshot(db);
      return {
        companies: Number(db.prepare("SELECT count(*) AS n FROM companies").get()?.n),
        auditEntries: Number(db.prepare("SELECT count(*) AS n FROM audit").get()?.n),
      };
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem("Raven decrypted the file, but its database failed the recovery checks.");
  } finally {
    // Keep the authenticated file intact for an on-disk restore.
    if (wal) data[18] = data[19] = 2;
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

export async function decryptBackup(backup: Buffer, passphrase: unknown): Promise<Buffer> {
  if (
    backup.length <= headerLength + authTagLength ||
    !backup.subarray(0, version.length).equals(version)
  )
    throw new Error("Invalid or unsupported Raven backup.");
  validate(passphrase);
  const header = backup.subarray(0, headerLength);
  const salt = header.subarray(version.length, version.length + saltLength);
  const nonce = header.subarray(-nonceLength);
  const key = await deriveKey(passphrase, salt);
  try {
    const cipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, nonce, { authTagLength });
    cipher.setAAD(header);
    cipher.setAuthTag(backup.subarray(-authTagLength));
    const data = cipher.update(backup.subarray(headerLength, -authTagLength));
    try {
      cipher.final();
      return data;
    } catch {
      data.fill(0);
      throw new Error("Incorrect passphrase or damaged Raven backup.");
    }
  } finally {
    key.fill(0);
  }
}
