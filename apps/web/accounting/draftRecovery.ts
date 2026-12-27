import { gcm } from "@noble/ciphers/aes.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/ciphers/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import type { ScreenProps, Route } from "./books";

export type Collection = "invoices" | "quotations" | "orders";
export type RecoveryRoute = Extract<Route, { page: "compose" | "quotations" | "orders" }>;
export type Snapshot = {
  collection: Collection;
  key: string;
  route: RecoveryRoute;
  label: string;
  value: unknown;
  source?: string;
  revision: number;
  saved: number;
};
export type Candidate = { snapshot: Snapshot; token: string };
export const fingerprint = (value: unknown) =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify(value))));
const lifetime = 7 * 86400000;

export function available(snapshot: Snapshot, books: ScreenProps["books"]) {
  const { route, collection, source, revision } = snapshot;
  if (
    revision > books.revision ||
    snapshot.saved > Date.now() + 60000 ||
    Date.now() - snapshot.saved > lifetime
  )
    return false;
  if (!source)
    return (
      revision === books.revision &&
      (!route.id ||
        (route.page === "quotations" &&
          route.copy &&
          books.quotations.some((q) => q.id === route.id && q.status !== "draft")))
    );
  const current = books[collection].find((record) => record.id === route.id);
  return current?.status === "draft" && fingerprint(current) === source;
}

export function openRecovery(storage: Storage, company: string, operator: string, secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error("Invalid recovery key");
  const key = hexToBytes(secret);
  const prefix = "raven.drafts.v1." + fingerprint([company, operator, secret]) + ".";
  const address = (s: Pick<Snapshot, "key" | "collection">) =>
    prefix + fingerprint([secret, s.collection, s.key]);
  function current(s: Snapshot, token: string | null) {
    return storage.getItem(address(s)) === token;
  }
  return {
    close: () => key.fill(0),
    current,
    write(s: Snapshot, previous: string | null) {
      const name = address(s);
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const cipher = gcm(key, nonce, utf8ToBytes(name));
      const token = bytesToHex(nonce) + bytesToHex(cipher.encrypt(utf8ToBytes(JSON.stringify(s))));
      if (!current(s, previous)) throw new Error("Draft changed");
      storage.setItem(name, token);
      return token;
    },
    discard({ snapshot, token }: Candidate) {
      if (!current(snapshot, token)) return false;
      storage.removeItem(address(snapshot));
      return true;
    },
    list() {
      const entries: Candidate[] = [];
      let damaged = false;
      for (let i = storage.length - 1; i >= 0; i--) {
        const name = storage.key(i);
        if (!name?.startsWith(prefix)) continue;
        const token = storage.getItem(name);
        if (token === null) continue;
        try {
          const cipher = gcm(key, hexToBytes(token.slice(0, 24)), utf8ToBytes(name));
          const snapshot: Snapshot = JSON.parse(
            new TextDecoder().decode(cipher.decrypt(hexToBytes(token.slice(24)))),
          );
          if (
            address(snapshot) !== name ||
            !snapshot.key.startsWith(company + ":") ||
            !Number.isSafeInteger(snapshot.saved)
          )
            throw new Error("Invalid draft");
          if (Date.now() - snapshot.saved > lifetime) {
            if (current(snapshot, token)) storage.removeItem(name);
          } else entries.push({ snapshot, token });
        } catch {
          damaged = true;
        }
      }
      return { entries: entries.sort((a, b) => b.snapshot.saved - a.snapshot.saved), damaged };
    },
  };
}
