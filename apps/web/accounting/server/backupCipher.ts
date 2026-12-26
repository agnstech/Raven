import * as NodeCrypto from "node:crypto";
import { Problem } from "./ledger.ts";

// Version 1 fixes the scrypt parameters and authenticates the entire header.
const version = Buffer.from("RAVEN\x00\x01");
const saltLength = 16;
const nonceLength = 12;
const headerLength = version.length + saltLength + nonceLength;
const authTagLength = 16;

export function validatePassphrase(passphrase: unknown): asserts passphrase is string {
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

export async function encryptSnapshot(passphrase: string, read: () => Uint8Array): Promise<Buffer> {
  validatePassphrase(passphrase);
  let key: Buffer | undefined;
  let data: Uint8Array | undefined;
  try {
    const salt = NodeCrypto.randomBytes(saltLength);
    const nonce = NodeCrypto.randomBytes(nonceLength);
    const header = Buffer.concat([version, salt, nonce]);
    key = await deriveKey(passphrase, salt);
    const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, nonce, { authTagLength });
    cipher.setAAD(header);
    data = read();
    return Buffer.concat([header, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  } finally {
    key?.fill(0);
    data?.fill(0);
  }
}

export async function decryptBackup(backup: Buffer, passphrase: unknown): Promise<Buffer> {
  if (
    backup.length <= headerLength + authTagLength ||
    !backup.subarray(0, version.length).equals(version)
  )
    throw new Error("Invalid or unsupported Raven backup.");
  validatePassphrase(passphrase);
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
