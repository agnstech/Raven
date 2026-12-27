import { useContext, useEffect, useId, useState, type FormEvent } from "react";
import { Download, HardDrive, LockKeyhole } from "lucide-react";
import { Button } from "~/components/ui/button";
import { SignedInOwner } from "./AccessPanel";
import { ErrorNote, Modal } from "./Common";
import { BackupPassphraseFields, readNewBackupPassphrase } from "./ProtectedBackup";

type Status = {
  mirror?: { drive: string; failed: boolean; verified?: { checked: number; name: string } };
  live?: { state: "off" | "encrypt" | "on" | "decrypt"; generation: string | null };
  failed: boolean;
  supported: boolean;
  generation: string | null;
  unreadable?: string;
  verified?: { name: string; modified: number; bytes: number };
};

const liveLabels = {
  encrypt: "Encrypt live books",
  decrypt: "Decrypt live books",
  cancel: "Cancel scheduled change",
};
type Protection = {
  action: "enable" | "disable" | keyof typeof liveLabels;
  generation: Status["generation"];
};

export async function loadStatus(method: "GET" | "POST", signal: AbortSignal): Promise<Status> {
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
  const mirror = status?.mirror;
  const live = status?.live;
  const active = live?.state === "on" || live?.state === "decrypt";
  const scheduled = live?.state === "encrypt" || live?.state === "decrypt";
  const liveAction = scheduled ? "cancel" : active ? "decrypt" : "encrypt";
  const action = protection?.action;
  const editingLive = action === "encrypt" || action === "decrypt" || action === "cancel";
  const disabling = action === "disable" || action === "decrypt";
  const enableLabel = encrypted ? "Change backup passphrase" : "Turn on encryption";
  const changeLabel = editingLive
    ? liveLabels[action]
    : disabling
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

  async function saveMirror(drive: string | null) {
    if (!owner || !status || busy) return;
    setActivity("saving");
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/daily-backup/protection", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Aara": "1" },
        body: JSON.stringify({
          action: "mirror",
          generation: status.generation,
          previous: mirror?.drive ?? null,
          drive,
        }),
        signal: AbortSignal.timeout(30000),
        cache: "no-store",
        redirect: "error",
      });
      const next: Status | { error: string } = await response.json();
      if ("error" in next) return setError(next.error);
      if (!response.ok) throw new Error();
      setStatus(next);
      if (!drive) setNotice("Mirror stopped. Existing copies remain on the drive.");
      window.dispatchEvent(new Event("raven-backup-check"));
    } catch {
      setError("Could not confirm mirror settings. Check the backup status.");
    } finally {
      setActivity(undefined);
    }
  }

  function openProtection(action: Protection["action"]) {
    if (!owner || !status || busy) return;
    setError("");
    setNotice("");
    setProtection({
      action,
      generation:
        action === "enable" || action === "disable"
          ? status.generation
          : (status.live?.generation ?? null),
    });
  }

  function closeProtection() {
    if (activity !== "saving") {
      setProtection(undefined);
      setError("");
    }
  }

  async function saveProtection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!owner || !protection || activity) return;
    const form = event.currentTarget;
    const credentials =
      action === "enable" || action === "encrypt" ? readNewBackupPassphrase(form) : undefined;
    if (credentials?.error !== undefined) return setError(credentials.error);
    const body = JSON.stringify({ ...protection, ...credentials });
    form.reset();
    setError("");
    setActivity("saving");
    try {
      const response = await fetch(
        editingLive ? "/api/live-protection" : "/api/daily-backup/protection",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Aara": "1" },
          body,
          signal: AbortSignal.timeout(30000),
          cache: "no-store",
          redirect: "error",
        },
      );
      const next: Status | { error: string } = await response.json();
      if (!response.ok && "error" in next && typeof next.error === "string") {
        setError(next.error);
        return;
      }
      if (!response.ok || !("generation" in next)) throw new Error("Backup status unavailable");
      setStatus(next);
      setNotice(
        editingLive
          ? ""
          : protection.action === "disable"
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
                {encrypted && !active && !scheduled && !mirror && (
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
      {owner && status?.supported && encrypted && (
        <div className="grid gap-2 p-3">
          <strong role="status" className="font-medium">
            {mirror
              ? mirror.failed
                ? "Backup mirror failed"
                : mirror.verified
                  ? "Backup mirror verified"
                  : "Backup mirror pending"
              : "Mirror encrypted daily backups"}
          </strong>
          <p className="break-words text-xs leading-5 text-muted-foreground">
            {mirror ? (
              <>
                {mirror.drive}:&#92;Raven Backups
                {mirror.verified && (
                  <>
                    {" "}
                    ? Last verified {new Date(mirror.verified.checked).toLocaleString("en-IN")} (
                    {mirror.verified.name})
                  </>
                )}
                {mirror.failed && (
                  <span className="block text-destructive">
                    Check the local backup, reconnect the original drive and check free space and
                    permissions. Move any damaged copy aside. Raven retries every minute.
                  </span>
                )}
              </>
            ) : (
              "Connect a separate NTFS drive. Raven copies the current encrypted daily snapshot into Raven Backups and verifies it. Earlier days are excluded."
            )}
          </p>
          {mirror ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="justify-self-start"
              disabled={busy}
              onClick={() => saveMirror(null)}
            >
              Stop mirroring
            </Button>
          ) : (
            <form
              className="flex flex-wrap items-center gap-2 text-sm"
              onSubmit={(event) => {
                event.preventDefault();
                void saveMirror(
                  String(new FormData(event.currentTarget).get("drive")).toUpperCase(),
                );
              }}
            >
              <label>
                Drive letter{" "}
                <input
                  name="drive"
                  required
                  maxLength={1}
                  pattern="[A-Za-z]"
                  placeholder="E"
                  className="w-12 rounded border bg-transparent p-1 uppercase"
                  disabled={busy}
                />
              </label>
              <Button type="submit" variant="outline" size="sm" disabled={busy}>
                Start mirroring
              </Button>
            </form>
          )}
          {!protection && <ErrorNote text={error} />}
        </div>
      )}
      {live && (
        <div className="flex items-start gap-3 p-3">
          <LockKeyhole
            size={17}
            className={
              active ? "mt-0.5 shrink-0 text-gain" : "mt-0.5 shrink-0 text-muted-foreground"
            }
          />
          <div className="grid min-w-0 gap-2">
            <div role="status">
              <strong className="font-medium">
                {active ? "Live books encrypted" : "Live books unencrypted"}
              </strong>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {scheduled ? (
                  <>
                    <b>{active ? "Decryption scheduled." : "Encryption scheduled."}</b> Save work in
                    all tabs, stop the Raven server and restart it under this Windows account. Check
                    the status here after restart.
                  </>
                ) : active ? (
                  "Windows unlocks all companies under this account. Keep your live passphrase separately for offline recovery. Automatic backup encryption must stay on."
                ) : encrypted ? (
                  "Protect all companies on disk with a separate live passphrase. Changes take effect when the server restarts."
                ) : (
                  "Turn on automatic backup encryption first to protect the live database on this PC."
                )}
              </p>
            </div>
            {owner && encrypted && (
              <Button
                className="justify-self-start"
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || (liveAction === "encrypt" && status?.failed)}
                onClick={() => openProtection(liveAction)}
              >
                {liveLabels[liveAction]}
              </Button>
            )}
          </div>
        </div>
      )}
      {status && !active && (
        <a
          className="flex items-center gap-2 p-3 text-xs text-muted-foreground hover:text-foreground"
          href="/api/backup"
          download
        >
          <Download size={14} />
          Download unencrypted copy of all books
        </a>
      )}
      {owner && protection && (
        <Modal
          title={changeLabel}
          close={closeProtection}
          descriptionId={descriptionId}
          {...(disabling ? { role: "alertdialog" as const } : {})}
        >
          <form className="grid gap-4" method="post" autoComplete="off" onSubmit={saveProtection}>
            {editingLive ? (
              <>
                <p id={descriptionId} className="text-[13px] leading-5">
                  {action === "encrypt"
                    ? "Choose a separate live books passphrase. At the next server restart Raven will save an encrypted backup, then encrypt all companies. Windows will unlock the database automatically for this Windows account."
                    : action === "decrypt"
                      ? "At the next server restart Raven will save an encrypted backup, then write all companies to a plain SQLite database. Anyone with access to the file can read the books. Regular backups stay encrypted."
                      : "Keep the current encryption setting for all companies. The scheduled change will be removed."}
                </p>
                {action === "encrypt" && (
                  <>
                    <p className="text-[13px] leading-5 text-muted-foreground">
                      Store this passphrase separately for recovery on another PC. Earlier copies,
                      browser data and access settings stay outside this protection. Allow disk
                      space for two extra copies.
                    </p>
                    <BackupPassphraseFields disabled={busy} />
                    <label className="flex items-start gap-2 text-[13px]">
                      <input type="checkbox" className="mt-1" required disabled={busy} />
                      I saved the live books passphrase separately.
                    </label>
                  </>
                )}
              </>
            ) : disabling ? (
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
