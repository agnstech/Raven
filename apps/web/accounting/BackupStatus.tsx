import { useEffect, useState } from "react";
import { HardDrive } from "lucide-react";
import { Button } from "~/components/ui/button";

type Status = {
  failed: boolean;
  unreadable?: string;
  verified?: { name: string; modified: number; bytes: number };
};

async function loadStatus(method: "GET" | "POST", signal: AbortSignal): Promise<Status> {
  const response = await fetch("/api/daily-backup", {
    method,
    headers: { "X-Aara": "1" },
    signal,
    redirect: "error",
  });
  if (!response.ok) throw new Error("Backup status unavailable");
  return response.json();
}

export function BackupStatus() {
  const [status, setStatus] = useState<Status>();
  const [checking, setChecking] = useState(false);
  const [loading, setLoading] = useState(true);
  const busy = checking || loading;
  const file = status?.verified;

  useEffect(() => {
    if (checking) return;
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
  }, [checking]);

  async function check() {
    setChecking(true);
    try {
      setStatus(await loadStatus("POST", AbortSignal.timeout(30000)));
      window.dispatchEvent(new Event("raven-backup-check"));
    } catch {
      setStatus(undefined);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="my-4 flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
      <HardDrive size={17} className="text-muted-foreground" />
      <div className="min-w-0 flex-[1_1_190px] break-words" role="status">
        <strong className="font-medium">
          {busy
            ? "Checking daily backup…"
            : status?.failed
              ? "Daily backup failed"
              : file
                ? "Daily backup verified"
                : status
                  ? "First backup pending"
                  : "Backup status unavailable"}
        </strong>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {status?.unreadable ? (
            <>
              Raven could not verify {status.unreadable}. Download an encrypted copy now. Keep the
              suspect file and move it out of the backups folder before retrying.
            </>
          ) : status?.failed ? (
            "Check disk space and folder permissions. Raven retries every minute. Download a protected copy now."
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
        </p>
      </div>
      <Button type="button" variant="outline" disabled={busy} onClick={check}>
        {file ? "Recheck" : "Check now"}
      </Button>
    </div>
  );
}
