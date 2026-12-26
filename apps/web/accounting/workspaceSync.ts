import { useEffect, useState } from "react";

export function useWorkspaceSync(companyId: string, revision: number) {
  const [backupFailed, setBackupFailed] = useState(false);
  const [latest, setLatest] = useState<{ companyId: string; revision: number }>();
  const stale = latest?.companyId === companyId && latest.revision > revision;

  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    let pending = false;
    async function check() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const response = await fetch("/api/revision?companyId=" + encodeURIComponent(companyId), {
          headers: { "X-Aara": "1" },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (response.status === 401)
          window.dispatchEvent(new CustomEvent("raven-access", { detail: true }));
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted && result?.companyId === companyId)
          setBackupFailed(result.backupFailed === true);
        if (
          !controller.signal.aborted &&
          result?.companyId === companyId &&
          Number.isSafeInteger(result.revision)
        )
          setLatest((last) =>
            last?.companyId === companyId && last.revision === result.revision
              ? last
              : { companyId, revision: result.revision },
          );
      } catch {
        // A missed check is retried on focus or the next visible interval.
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(check, 30000);
    void check();
    window.addEventListener("raven-backup-check", check);
    window.addEventListener("raven-revision-check", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("raven-backup-check", check);
      window.removeEventListener("raven-revision-check", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [companyId]);

  return { stale, backupFailed };
}
