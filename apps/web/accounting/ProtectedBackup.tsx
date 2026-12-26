import { FolderClock, LockKeyhole, ShieldCheck } from "lucide-react";
import { useContext, useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Copy, ErrorNote, labelClass, Modal } from "./Common";
import { SignedInOwner } from "./AccessPanel";

export function readNewBackupPassphrase(form: HTMLFormElement) {
  const fields = new FormData(form);
  const passphrase = fields.get("passphrase");
  const confirmation = fields.get("confirmation");
  if (
    typeof passphrase !== "string" ||
    passphrase.length > 512 ||
    Array.from(passphrase.trim()).length < 12 ||
    Array.from(passphrase).length > 256 ||
    /[\p{Cc}\p{Cs}]/u.test(passphrase)
  )
    return {
      error: "Use 12 to 256 printable characters. Outer spaces do not count toward the minimum.",
    };
  if (passphrase !== confirmation) return { error: "The passphrases do not match." };
  return { passphrase, confirmation };
}

export function BackupPassphraseFields({ disabled }: { disabled: boolean }) {
  return (
    <>
      <label className={labelClass}>
        Passphrase (12 to 256 characters)
        <Input
          nativeInput
          type="password"
          name="passphrase"
          autoComplete="off"
          maxLength={512}
          required
          disabled={disabled}
        />
      </label>
      <label className={labelClass}>
        Confirm passphrase
        <Input
          nativeInput
          type="password"
          name="confirmation"
          autoComplete="off"
          maxLength={512}
          required
          disabled={disabled}
        />
      </label>
    </>
  );
}

async function download(passphrase: string) {
  const response = await fetch("/api/protected-backup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Aara": "1" },
    body: JSON.stringify({ passphrase }),
    cache: "no-store",
    redirect: "error",
  });
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0] !== "application/octet-stream"
  )
    throw new Error("Backup unavailable.");
  const blob = await response.blob();
  if (!blob.size) throw new Error("Empty backup.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `Raven-${Date.now()}.raven`;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }
}

function RecoveryInstructions({ directory }: { directory: string }) {
  return (
    <>
      <div className="rounded-lg border border-border bg-muted/40 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <strong className="text-sm">New workspace folder</strong>
          <Copy value={directory} />
        </div>
        <code className="block text-xs leading-5 wrap-anywhere select-all">{directory}</code>
      </div>
      <ol className="grid list-decimal gap-2 pl-5 text-[13px] leading-5">
        <li>Copy the folder path, save your work and stop the Raven server.</li>
        <li>
          Set <code>RAVEN_DATA_DIR</code> to this path and restart Raven in desktop mode. Set an
          owner passphrase again, then check your companies, balances and recent transactions.
        </li>
        <li>To switch back, stop Raven, restore the previous setting and restart.</li>
      </ol>
    </>
  );
}

function OpenBackup({ mode }: { mode: "verify" | "restore" }) {
  const restore = mode === "restore";
  const action = restore ? "Restore to new folder" : "Verify backup";
  const progress = restore ? "Restoring…" : "Verifying…";
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ message: string; directory?: string }>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = fields.get("backup");
    const passphrase = fields.get("passphrase");
    if (!(file instanceof File) || !file.size) return setError("Choose a .raven backup file.");
    if (file.size > 64 * 1024 * 1024)
      return setError("For files over 64 MiB, use the offline recovery tool.");
    if (typeof passphrase !== "string" || !passphrase || passphrase.includes("\0"))
      return setError("Enter the backup passphrase.");
    setError("");
    setBusy(true);
    try {
      const response = await fetch(restore ? "/api/restore" : "/api/verify-backup", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Aara": "1" },
        body: new Blob([passphrase, "\0", file]),
        cache: "no-store",
        redirect: "error",
      });
      const data = await response.json();
      if (!response.ok && typeof data.error === "string") return setError(data.error);
      const audit = restore ? data.audit : data.auditEntries;
      if (
        !response.ok ||
        !Number.isInteger(data.companies) ||
        !Number.isInteger(audit) ||
        (restore && (typeof data.directory !== "string" || !data.directory))
      )
        throw new Error("Unexpected backup result.");
      form.reset();
      const counts = `${data.companies} ${data.companies === 1 ? "company" : "companies"} and ${audit} audit ${audit === 1 ? "entry" : "entries"}`;
      setResult(
        restore
          ? { message: `Restored ${counts} from ${file.name}.`, directory: data.directory }
          : { message: `${file.name} passed the recovery checks. It contains ${counts}.` },
      );
    } catch {
      setError(
        restore
          ? "Could not confirm recovery. Before retrying, look beside your current workspace for a new folder starting with Raven-restored-."
          : "Could not verify the backup. Check that Raven is running and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (busy) return;
    setError("");
    setResult(undefined);
    setOpen(false);
  }
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {restore ? <FolderClock /> : <ShieldCheck />}
        {restore ? "Restore backup" : "Verify backup"}
      </Button>
      {open && (
        <Modal
          title={restore ? "Restore encrypted backup" : "Verify encrypted backup"}
          close={close}
        >
          {result ? (
            <div className="grid gap-4">
              <p role="status" className="text-sm wrap-anywhere">
                {result.message}
              </p>
              <p className="text-[13px] text-muted-foreground">Your current books are unchanged.</p>
              {result.directory && <RecoveryInstructions directory={result.directory} />}
              <Button className="justify-self-end" onClick={close}>
                Done
              </Button>
            </div>
          ) : (
            <form className="grid gap-4" method="post" autoComplete="off" onSubmit={submit}>
              {restore ? (
                <div className="grid gap-2 text-[13px] leading-5">
                  <p>
                    Raven will check the backup and restore all companies to a new folder beside
                    your current workspace. Your current books stay open and unchanged.
                  </p>
                  <p className="text-muted-foreground">
                    The restored copy is unencrypted and starts without an owner passphrase. Only
                    restore on a trusted computer.
                  </p>
                </div>
              ) : (
                <p className="text-[13px] leading-5 text-muted-foreground">
                  Check that Raven can decrypt your backup and read its database on this computer.
                  This leaves your current books unchanged.
                </p>
              )}
              <label className={labelClass}>
                Backup file (.raven, up to 64 MiB)
                <Input
                  nativeInput
                  type="file"
                  accept=".raven"
                  name="backup"
                  required
                  disabled={busy}
                />
              </label>
              <label className={labelClass}>
                Backup passphrase
                <Input
                  nativeInput
                  type="password"
                  name="passphrase"
                  autoComplete="off"
                  maxLength={512}
                  required
                  disabled={busy}
                />
              </label>
              <ErrorNote text={error} />
              <footer className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" disabled={busy} onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? progress : action}
                </Button>
              </footer>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}

export function ProtectedBackup() {
  const owner = useContext(SignedInOwner);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const credentials = readNewBackupPassphrase(form);
    if (credentials.error !== undefined) return setError(credentials.error);
    form.reset();
    setBusy(true);
    setError("");
    try {
      await download(credentials.passphrase);
      setOpen(false);
    } catch {
      setError(
        "Could not download the encrypted backup. Check that Raven is running and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        <LockKeyhole />
        Download encrypted backup
      </Button>
      <OpenBackup mode="verify" />
      {owner ? (
        <OpenBackup mode="restore" />
      ) : (
        <p className="w-full text-xs leading-5 text-muted-foreground">
          Set a passphrase under Local access above to restore an encrypted backup to a new folder.
        </p>
      )}
      {open && (
        <Modal title="Encrypted backup" close={() => !busy && setOpen(false)}>
          <form className="grid gap-4" method="post" onSubmit={submit} autoComplete="off">
            <p className="text-[13px] leading-5 text-muted-foreground">
              This encrypted .raven download includes all companies. It uses its own passphrase,
              independent of the live books and daily backup settings.
            </p>
            <p className="text-[13px] leading-5">
              Keep the passphrase separately. Raven cannot recover this file if you lose it. Use
              Restore backup for files up to 64 MiB or the offline recovery tool for larger files.
            </p>
            <BackupPassphraseFields disabled={busy} />
            <ErrorNote text={error} />
            <footer className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Encrypting…" : "Encrypt and download"}
              </Button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
