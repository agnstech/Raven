// oxlint-disable effecttsgo/node-builtin-import -- Standalone Node service.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";

export type Destination = { drive: string; volume: string };
export type ResolveDrive = (drive: string) => Promise<{ root: string; volume: string }>;

export async function windowsDrive(drive: string) {
  if (!/^[A-Z]$/.test(drive) || NodePath.sep !== "\\") throw new Error("Invalid drive");
  const root = drive + ":\\";
  const stat = await NodeFSP.stat(root, { bigint: true });
  if (!stat.isDirectory()) throw new Error("Drive unavailable");
  return { root, volume: String(stat.dev) };
}

async function checksum(path: string) {
  const file = await NodeFSP.open(path, "r");
  try {
    const hash = NodeCrypto.createHash("sha256");
    for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await file.close();
  }
}

export function backupMirror(directory: string, resolve: ResolveDrive) {
  let last: { path: string; stamp: string; checked: number } | undefined;
  async function locate(drive: string) {
    if (!/^[A-Z]$/.test(drive)) throw new Error("Invalid drive");
    const target = await resolve(drive);
    const local = await NodeFSP.stat(directory, { bigint: true });
    if (String(local.dev) === target.volume) throw new Error("Choose another volume");
    return target;
  }

  async function copy(setting: Destination, name: string, digest: string, force: boolean) {
    const { root, volume } = await locate(setting.drive);
    if (volume !== setting.volume || !/^books-[\d-]+[a-f0-9]{32}\.raven$/.test(name))
      throw new Error("Unexpected volume or snapshot");
    const folder = NodePath.join(root, "Raven Backups");
    await NodeFSP.mkdir(folder, { recursive: true });
    if (!(await NodeFSP.lstat(folder)).isDirectory()) throw new Error("Invalid backup folder");
    const path = NodePath.join(folder, name);
    const existing = await NodeFSP.lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    const stamp = (s: { ino: number; size: number; mtimeMs: number; ctimeMs: number }) =>
      [s.ino, s.size, s.mtimeMs, s.ctimeMs, digest].join("/");
    if (existing) {
      if (!existing.isFile()) throw new Error("Invalid mirror file");
      if (!force && last?.path === path && last.stamp === stamp(existing)) return last.checked;
      if ((await checksum(path)) !== digest) throw new Error("Mirror differs");
    } else {
      const stage = await NodeFSP.mkdtemp(NodePath.join(folder, ".pending-"));
      const temp = NodePath.join(stage, "snapshot.raven");
      try {
        await NodeFSP.copyFile(
          NodePath.join(directory, "backups", name),
          temp,
          NodeFSP.constants.COPYFILE_EXCL,
        );
        const file = await NodeFSP.open(temp, "r+");
        try {
          await file.sync();
        } finally {
          await file.close();
        }
        if ((await checksum(temp)) !== digest) throw new Error("Copy failed verification");
        await NodeFSP.link(temp, path);
      } finally {
        await NodeFSP.rm(temp, { force: true });
        await NodeFSP.rmdir(stage);
      }
    }
    const after = await NodeFSP.lstat(path);
    if (!after.isFile() || (existing && stamp(existing) !== stamp(after)))
      throw new Error("Mirror changed");
    last = { path, stamp: stamp(after), checked: Date.now() };
    return last.checked;
  }
  return { locate, copy };
}
