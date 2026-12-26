import { useContext, useEffect, useId, useState, type FormEvent } from "react";
import { HardDrive, LockKeyhole } from "lucide-react";
import { Button } from "~/components/ui/button";
import { SignedInOwner } from "./AccessPanel";
import { ErrorNote, Modal } from "./Common";
import { BackupPassphraseFields, readNewBackupPassphrase } from "./ProtectedBackup";

type Status = {
  failed: boolean;
  supported: boolean;
  generation: string | null;
  unreadable?: string;
  verified?: { name: string; modified: number; bytes: number };
};

type Protection = { action: "enable" | "disable"; generation: Status["generation"] };

async function loadStatus(method: "GET" | "POST", signal: AbortSignal): Promise<Status> {
  const response = await fetch("/api/daily-backup", {
    method,
    headers: { "X-Aara": "1" },
    signal,
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("Backup status unavailable");
  return response.json();
}

export function BackupStatus() {
  const owner = useContext(SignedInOwner);
  const descriptionId = useId();
  const [status, setStatus] = useState<Status>();
  const [activity, setActivity] = useState<"checking" | "saving">();
  const [loading, setLoading] = useState(true);
  const [protection, setProtection] = useState<Protection>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const busy = !!activity || loading;
  const file = status?.verified;
  const encrypted = status?.generation != null;
  const disabling = protection?.action === "disable";
  const enableLabel = encrypted ? "Change backup passphrase" : "Turn on encryption";
  const changeLabel = disabling
    ? "Turn off encryption"
    : protection?.generation == null
      ? "Turn on encryption"
      : "Change backup passphrase";

  useEffect(() => {
    if (activity) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
        const next = await loadStatus("GET", signal);
        if (!controller.signal.aborted) setStatus(next);
      } catch {
        if (!controller.signal.aborted) setStatus(undefined);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [activity]);

  async function check() {
    setActivity("checking");
    try {
      setStatus(await loadStatus("POST", AbortSignal.timeout(30000)));
      window.dispatchEvent(new Event("raven-backup-check"));
    } catch {
      setStatus(undefined);
    } finally {
      setActivity(undefined);
    }
  }

  function openProtection(action: Protection["action"]) {
    if (!owner || !status || busy) return;
    setError("");
    setNotice("");
    setProtection({ action, generation: status.generation });
  }

  function closeProtection() {
    if (activity !== "saving") setProtection(undefined);
  }

  async function saveProtection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!owner || !protection || activity) return;
    const form = event.currentTarget;
    const credentials = protection.action === "enable" ? readNewBackupPassphrase(form) : undefined;
    if (credentials?.error !== undefined) return setError(credentials.error);
    const body = JSON.stringify({ ...protection, ...credentials });
    form.reset();
    setError("");
    setActivity("saving");
    try {
      const response = await fetch("/api/daily-backup/protection", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Aara": "1" },
        body,
        signal: AbortSignal.timeout(30000),
        cache: "no-store",
        redirect: "error",
      });
      const next: Status | { error: string } = await response.json();
      if (!response.ok && "error" in next && typeof next.error === "string") {
        setError(next.error);
        return;
      }
      if (!response.ok || !("generation" in next)) throw new Error("Backup status unavailable");
      setStatus(next);
      setNotice(
        protection.action === "disable"
          ? "Automatic backup encryption turned off."
          : protection.generation == null
            ? "Automatic backup encryption turned on."
            : "Automatic backup passphrase changed.",
      );
      setProtection(undefined);
      window.dispatchEvent(new Event("raven-backup-check"));
    } catch {
      setError("Could not confirm the change. Close this dialog and check the backup status.");
    } finally {
      setActivity(undefined);
    }
  }

  return (
    <div className="my-4 divide-y divide-border rounded-xl border border-border">
      <div className="flex flex-wrap items-center gap-3 p-3">
        <HardDrive size={17} className="text-muted-foreground" />
        <div className="min-w-0 flex-[1_1_190px] break-words" role="status">
          <strong className="font-medium">
            {loading || activity === "checking"
              ? "Checking daily backup…"
              : status?.failed
                ? "Daily backup failed"
                : file
                  ? file.name.endsWith(".raven")
                    ? "Encrypted daily backup verified"
                    : "Daily backup verified"
                  : status
                    ? "First backup pending"
                    : "Backup status unavailable"}
          </strong>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {status?.unreadable ? (
              <>
                Raven could not verify {status.unreadable}. Download an encrypted copy now. If the
                file is damaged, keep it and move it out of the backups folder before retrying.
              </>
            ) : status?.failed ? (
              "Check disk space and folder permissions. Raven retries every minute. Download an encrypted copy now."
            ) : file ? (
              <>
                {file.name} ·{" "}
                {new Date(file.modified).toLocaleString("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}{" "}
                · {Math.ceil(file.bytes / 1024).toLocaleString("en-IN")} KB
                <br />
                Later changes are excluded. Rechecking keeps the original file.
              </>
            ) : status ? (
              "Raven takes the first snapshot within a minute of creating a company."
            ) : (
              !busy && "Check that the local server is running and try again."
            )}
            {status?.failed && encrypted && (
              <span className="mt-1 block">
                If the original Windows account or its backup key is unavailable, Raven cannot
                create or verify encrypted backups.
              </span>
            )}
          </p>
        </div>
        <Button type="button" variant="outline" disabled={busy} onClick={check}>
          {file ? "Recheck" : "Check now"}
        </Button>
      </div>
      {status && (
        <div className="flex items-start gap-3 p-3">
          <LockKeyhole
            size={17}
            className={
              encrypted ? "mt-0.5 shrink-0 text-gain" : "mt-0.5 shrink-0 text-muted-foreground"
            }
          />
          <div className="grid min-w-0 gap-2">
            <div>
              <strong className="font-medium">
                {encrypted ? "Automatic backup encryption on" : "Automatic backup encryption off"}
              </strong>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {encrypted
                  ? "New daily and pre-upgrade backups are encrypted. Keep their passphrase separately for recovery."
                  : status.supported
                    ? "New daily and pre-upgrade backups are plain SQLite snapshots."
                    : "Encryption for automatic backups is available in the Windows desktop app."}
              </p>
            </div>
            {(status.supported || encrypted) && owner && (
              <div className="flex flex-wrap gap-2">
                {status.supported && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => openProtection("enable")}
                  >
                    {enableLabel}
                  </Button>
                )}
                {encrypted && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => openProtection("disable")}
                  >
                    Turn off encryption
                  </Button>
                )}
              </div>
            )}
            {(status.supported || encrypted) && !owner && (
              <p className="text-xs leading-5 text-muted-foreground">
                Set a passphrase under Local access above to manage automatic backup encryption.
              </p>
            )}
            {notice && (
              <p role="status" className="text-xs text-gain">
                {notice}
              </p>
            )}
          </div>
        </div>
      )}
      {owner && protection && (
        <Modal
          title={changeLabel}
          close={closeProtection}
          descriptionId={descriptionId}
          {...(disabling ? { role: "alertdialog" as const } : {})}
        >
          <form className="grid gap-4" method="post" autoComplete="off" onSubmit={saveProtection}>
            {disabling ? (
              <p id={descriptionId} className="text-[13px] leading-5">
                Future daily and pre-upgrade backups of all companies will be plain SQLite
                snapshots. Use the original passphrase to restore earlier encrypted backups.
              </p>
            ) : (
              <>
                <p id={descriptionId} className="text-[13px] leading-5">
                  Choose a backup passphrase separate from your Raven owner passphrase. It protects
                  future daily and pre-upgrade backups of all companies. Windows Data Protection
                  (DPAPI) secures the passphrase under the local Windows account so Raven can back
                  up automatically.
                </p>
                <p className="text-[13px] leading-5 text-muted-foreground">
                  Keep the passphrase separately so you can restore these files. Existing backups
                  keep their original format and passphrase.
                </p>
                <BackupPassphraseFields disabled={busy} />
              </>
            )}
            <ErrorNote text={error} />
            <footer className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                data-initial-focus={disabling ? true : undefined}
                disabled={busy}
                onClick={closeProtection}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={disabling ? "destructive-outline" : "default"}
                disabled={busy}
              >
                {activity === "saving" ? "Saving…" : changeLabel}
              </Button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
