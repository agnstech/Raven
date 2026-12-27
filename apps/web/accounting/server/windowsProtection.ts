// oxlint-disable effecttsgo/node-builtin-import -- Raven runs directly under Node.
import * as NodeBuffer from "node:buffer";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const systemRoot = process.env.SystemRoot ?? "";
const system32 = NodePath.join(systemRoot, "System32");
const powershell = NodePath.join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
const supported =
  // oxlint-disable-next-line t3code/no-global-process-runtime -- The standalone Node service uses the host Windows account.
  process.platform === "win32" && /^[a-z]:\\/i.test(systemRoot) && NodeFS.existsSync(powershell);
const maxWrappedBytes = 4096;
// A receipt can contain seven 100-character address fields plus its identifiers.
// Bound the actual UTF-8 payload to the previous 1,024-code-unit worst case.
const maxPlainBytes = 3072;
const checksumBytes = 32;
const failure = () => new Error("Windows data protection failed.");

const setup = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$dpapi = [Security.Cryptography.ProtectedData]
`;
const commands = {
  protect:
    setup + "[Console]::Write([Convert]::ToBase64String($dpapi::Protect($bytes, $null, $scope)))",
  unprotect:
    setup + "[Console]::Write([Convert]::ToBase64String($dpapi::Unprotect($bytes, $null, $scope)))",
};

async function run(operation: keyof typeof commands, data: Buffer) {
  const output = await new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      powershell,
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", commands[operation]],
      {
        cwd: system32,
        env: { SystemRoot: systemRoot, PATH: system32 },
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: 8192,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(data.toString("base64"));
  }).catch(() => {
    // execFile errors can include the command and stderr.
    throw failure();
  });
  const bytes = Buffer.from(output, "base64");
  if (!bytes.length || bytes.toString("base64") !== output) throw failure();
  return bytes;
}

export const windowsProtection = {
  supported,
  async protect(passphrase: string): Promise<Buffer> {
    if (
      !supported ||
      typeof passphrase !== "string" ||
      !passphrase ||
      Buffer.byteLength(passphrase, "utf8") > maxPlainBytes ||
      !passphrase.isWellFormed()
    )
      throw failure();
    const plain = Buffer.from(passphrase, "utf8");
    try {
      const blob = await run("protect", plain);
      if (blob.length + checksumBytes > maxWrappedBytes) throw failure();
      // DPAPI may accept trailing bytes. Check the entire stored blob for corruption.
      return Buffer.concat([blob, NodeCrypto.hash("sha256", blob, "buffer")]);
    } finally {
      plain.fill(0);
    }
  },
  async unprotect(wrapped: Uint8Array): Promise<string> {
    if (
      !supported ||
      !(wrapped instanceof Uint8Array) ||
      wrapped.length <= checksumBytes ||
      wrapped.length > maxWrappedBytes
    )
      throw failure();
    const data = Buffer.from(wrapped);
    const blob = data.subarray(0, -checksumBytes);
    if (!NodeCrypto.hash("sha256", blob, "buffer").equals(data.subarray(-checksumBytes)))
      throw failure();
    const plain = await run("unprotect", blob);
    try {
      if (!NodeBuffer.isUtf8(plain)) throw failure();
      return plain.toString("utf8");
    } finally {
      plain.fill(0);
    }
  },
};
