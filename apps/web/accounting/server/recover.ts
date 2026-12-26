// oxlint-disable effecttsgo/node-builtin-import -- Standalone, offline Node recovery tool.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadlinePromises from "node:readline/promises";
import * as NodeStream from "node:stream";
import { restore } from "./backup.ts";
import { decryptBackup } from "./protectedBackup.ts";

async function promptPassphrase() {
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
    process.stderr.write("Backup passphrase (hidden): ");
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

export async function recover(source: string, destination: string, passphrase: string) {
  const target = NodePath.resolve(destination);
  if (["", "-wal", "-shm", "-journal"].some((suffix) => NodeFS.existsSync(target + suffix)))
    throw new Error("Choose a new output file with no existing SQLite sidecars.");

  const data = await decryptBackup(NodeFS.readFileSync(source), passphrase);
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

if (import.meta.main) {
  try {
    const [, , source, destination] = process.argv;
    if (!source || !destination || process.argv.length !== 4)
      throw new Error("Usage: node recover.ts <backup.raven> <new-file.sqlite>");
    await recover(source, destination, await promptPassphrase());
    process.stdout.write(
      "Recovered and verified Raven books. The new SQLite file is unencrypted.\n",
    );
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Recovery failed.") + "\n");
    process.exitCode = 1;
  }
}
