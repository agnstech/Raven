import { LockKeyhole, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { ErrorNote, labelClass, Modal } from "./Common";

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

function VerifyBackup() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  async function verify(event: FormEvent<HTMLFormElement>) {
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
      const response = await fetch("/api/verify-backup", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Aara": "1" },
        body: new Blob([passphrase, "\0", file]),
        cache: "no-store",
        redirect: "error",
      });
      const data = await response.json();
      if (!response.ok && typeof data.error === "string") return setError(data.error);
      if (!response.ok || !Number.isInteger(data.companies) || !Number.isInteger(data.auditEntries))
        throw new Error("Unexpected verification result.");
      form.reset();
      setResult(
        `${file.name} passed the recovery checks. It contains ${data.companies} ${data.companies === 1 ? "company" : "companies"} and ${data.auditEntries} audit ${data.auditEntries === 1 ? "entry" : "entries"}.`,
      );
    } catch {
      setError("Could not verify the backup. Check that Raven is running and try again.");
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (busy) return;
    setError("");
    setResult("");
    setOpen(false);
  }
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <ShieldCheck /> Verify backup
      </Button>
      {open && (
        <Modal title="Verify encrypted backup" close={close}>
          {result ? (
            <div className="grid gap-4">
              <p role="status" className="text-sm wrap-anywhere">
                {result}
              </p>
              <p className="text-[13px] text-muted-foreground">Your current books are unchanged.</p>
              <Button className="justify-self-end" onClick={close}>
                Done
              </Button>
            </div>
          ) : (
            <form className="grid gap-4" method="post" autoComplete="off" onSubmit={verify}>
              <p className="text-[13px] leading-5 text-muted-foreground">
                Check that Raven can decrypt your backup and read its database on this computer.
                This leaves your current books unchanged.
              </p>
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
              <footer className="flex justify-end gap-2">
                <Button type="button" variant="outline" disabled={busy} onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? "Verifying…" : "Verify backup"}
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
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const passphrase = fields.get("passphrase");
    if (
      typeof passphrase !== "string" ||
      passphrase.length > 512 ||
      Array.from(passphrase.trim()).length < 12 ||
      Array.from(passphrase).length > 256 ||
      /[\p{Cc}\p{Cs}]/u.test(passphrase)
    )
      return setError(
        "Use 12 to 256 printable characters. Outer spaces do not count toward the minimum.",
      );
    if (passphrase !== fields.get("confirmation")) return setError("The passphrases do not match.");
    form.reset();
    setBusy(true);
    setError("");
    try {
      await download(passphrase);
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
      <VerifyBackup />
      {open && (
        <Modal title="Encrypted backup" close={() => !busy && setOpen(false)}>
          <form className="grid gap-4" method="post" onSubmit={submit} autoComplete="off">
            <p className="text-[13px] leading-5 text-muted-foreground">
              Only this .raven download is encrypted. It includes all companies. Your local books,
              daily snapshots and regular downloads remain unencrypted.
            </p>
            <p className="text-[13px] leading-5">
              Keep the passphrase separately. Raven cannot recover this file if you lose it.
              Restoring requires the offline recovery tool.
            </p>
            <label className={labelClass}>
              Passphrase (12 to 256 characters)
              <Input
                nativeInput
                type="password"
                name="passphrase"
                autoComplete="off"
                required
                disabled={busy}
              />
            </label>
            <label className={labelClass}>
              Confirm passphrase
              <Input
                nativeInput
                type="password"
                name="confirmation"
                autoComplete="off"
                required
                disabled={busy}
              />
            </label>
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
