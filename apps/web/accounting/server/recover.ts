// oxlint-disable effecttsgo/node-builtin-import -- Standalone, offline Node recovery tool.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadlinePromises from "node:readline/promises";
import * as NodeStream from "node:stream";
import { restore } from "./backup.ts";
import { decryptBackup } from "./protectedBackup.ts";
import { LocalAccess } from "./access.ts";
import { cancelPendingLive, readProtectedBooks } from "./liveBooks.ts";
import { claimWorkspace } from "./workspace.ts";

async function promptPassphrase(label: string) {
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new Error("Run recovery in an interactive terminal without redirection.");

  // Terminal mode turns off input echo. Discard readline's own display and history.
  // The promises interface also handles Backspace when TERM is set to dumb.
  const reader = NodeReadlinePromises.createInterface({
    input: process.stdin,
    output: new NodeStream.Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    }),
    terminal: true,
    historySize: 0,
  });
  try {
    process.stderr.write(label + " passphrase (hidden): ");
    return await new Promise<string>((resolve, reject) => {
      reader.once("line", resolve);
      reader.once("SIGINT", () => reader.close());
      reader.once("close", () => reject(new Error("Recovery cancelled.")));
    });
  } finally {
    reader.close();
    process.stderr.write("\n");
  }
}

export async function recover(
  source: string,
  destination: string,
  passphrase: string,
  live = false,
) {
  const target = NodePath.resolve(destination);
  if (["", "-wal", "-shm", "-journal"].some((suffix) => NodeFS.existsSync(target + suffix)))
    throw new Error("Choose a new output file with no existing SQLite sidecars.");

  const guard = live ? claimWorkspace(source) : undefined;
  let data: Buffer;
  try {
    data = live
      ? readProtectedBooks(source, passphrase)
      : await decryptBackup(NodeFS.readFileSync(source), passphrase);
  } finally {
    guard?.close();
  }
  try {
    const stage = NodeFS.mkdtempSync(NodePath.join(NodePath.dirname(target), ".raven-recovery-"));
    try {
      const snapshot = NodePath.join(stage, "snapshot.sqlite");
      NodeFS.writeFileSync(snapshot, data, { flag: "wx", mode: 0o600 });
      const verified = NodePath.join(stage, "verified");
      await restore(snapshot, verified);
      // Publish atomically. Even a file created during validation cannot be overwritten.
      NodeFS.linkSync(NodePath.join(verified, "books.sqlite"), target);
    } finally {
      NodeFS.rmSync(stage, { recursive: true, force: true });
    }
  } finally {
    data.fill(0);
  }
}

async function main() {
  if (process.argv[2] === "--cancel-live-change") {
    const directory = process.argv[3];
    if (
      !directory ||
      process.argv.length !== 4 ||
      !NodeFS.existsSync(NodePath.join(directory, "access.sqlite"))
    )
      throw new Error("Usage: node recover.ts --cancel-live-change <workspace>");
    const guard = claimWorkspace(directory);
    try {
      const access = new LocalAccess(NodePath.join(directory, "access.sqlite"));
      try {
        await cancelPendingLive(directory, access, await promptPassphrase("Owner"));
        process.stdout.write("Scheduled change cancelled. Restart Raven.\n");
      } finally {
        access.close();
      }
    } finally {
      guard.close();
    }
    return;
  }
  const live = process.argv[2] === "--live";
  const [source, destination, extra] = process.argv.slice(live ? 3 : 2);
  if (!source || !destination || extra !== undefined)
    throw new Error(
      "Usage: node recover.ts <backup.raven> <new-file.sqlite> or node recover.ts --live <workspace> <new-file.sqlite>",
    );
  await recover(source, destination, await promptPassphrase(live ? "Live books" : "Backup"), live);
  process.stdout.write("Recovered and verified Raven books. The new SQLite file is unencrypted.\n");
}
if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Recovery failed.") + "\n");
    process.exitCode = 1;
  }
}
