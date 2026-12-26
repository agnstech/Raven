import { LockKeyhole } from "lucide-react";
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
    <div className="mt-3">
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
