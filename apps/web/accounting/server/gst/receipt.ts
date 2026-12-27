import * as NodeCrypto from "node:crypto";
import type { windowsProtection } from "../windowsProtection.ts";
type Protection = typeof windowsProtection;
export async function seal(p: Protection, id: string, value: unknown) {
  const key = NodeCrypto.randomBytes(32),
    iv = NodeCrypto.randomBytes(12);
  const c = NodeCrypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(id));
  const bytes = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  const wrapped = await p.protect(key.toString("base64"));
  return Buffer.concat([
    iv,
    c.getAuthTag(),
    bytes,
    wrapped,
    Buffer.from([wrapped.length >> 8, wrapped.length & 255]),
  ]);
}
export async function unseal(p: Protection, id: string, raw: Uint8Array) {
  const b = Buffer.from(raw),
    offset = b.length - 2 - b.readUInt16BE(b.length - 2);
  const key = Buffer.from(await p.unprotect(b.subarray(offset, -2)), "base64");
  const d = NodeCrypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAAD(Buffer.from(id));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28, offset)), d.final()]).toString());
}
