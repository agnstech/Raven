import { useContext, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { SignedInOwner } from "./AccessPanel";

const endpoint = "/api/gst/lookup";
const options = {
  headers: { "X-Aara": "1", "X-Raven-User": "owner", "Content-Type": "application/json" },
  cache: "no-store",
  redirect: "error",
} as const;

function useGstStatus() {
  const owner = useContext(SignedInOwner);
  const [status, set] = useState<"checking" | "ready" | "missing" | "error">("checking");
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetch(endpoint, {
      ...options,
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const result = await r.json();
        if (!signal.aborted) set(result.configured === true ? "ready" : "missing");
      })
      .catch(() => {
        if (!signal.aborted) set("error");
      });
    return () => controller.abort();
  }, [owner]);
  return owner ? status : "locked";
}

export function GstConnection() {
  const status = useGstStatus();
  const [info, toggle] = useState(false);
  return (
    <section className="rounded-xl border border-border p-5 text-[13px]">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">GSTIN lookup</h2>
          <p className="mt-1 text-muted-foreground">
            Sandbox.co.in ·{" "}
            {
              {
                locked: "Set an owner passphrase under Access & backups to enable lookup.",
                checking: "Checking configuration…",
                ready: "Credentials configured. Check a GSTIN in Contacts.",
                missing: "Credentials required",
                error: "Could not check configuration. Reopen Connections to retry.",
              }[status]
            }
          </p>
        </div>
        <Button size="sm" variant="outline" aria-expanded={info} onClick={() => toggle(!info)}>
          {info ? "Hide setup" : "Setup"}
        </Button>
      </div>
      {info && (
        <div className="mt-3 grid gap-2 leading-5 text-muted-foreground">
          <p>
            Set <code>RAVEN_SANDBOX_API_KEY</code> and <code>RAVEN_SANDBOX_API_SECRET</code> in the
            Raven server environment and restart Raven. Keep these credentials out of Chat.
          </p>
          <p>
            In Contacts, enter a regular GSTIN and approve each lookup. Only the GSTIN is shared
            with Sandbox. Provider charges may apply.{" "}
            <a
              className="underline"
              href="https://developer.sandbox.co.in/guides/get-started/quickstart"
              target="_blank"
              rel="noreferrer"
            >
              Sandbox setup guide
            </a>
          </p>
        </div>
      )}
    </section>
  );
}

type Registration = { gstin: string; legalName: string; tradeName: string; status: string };
export function GstLookup({
  gstin,
  name,
  apply,
}: {
  gstin: string;
  name: string;
  apply: (name: string) => void;
}) {
  const status = useGstStatus();
  const [registration, set] = useState<Registration>();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  async function check() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    fail(false);
    try {
      const r = await fetch(endpoint, {
        ...options,
        method: "POST",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        body: JSON.stringify({ gstin, approved: true }),
      });
      if (!r.ok) throw new Error();
      const result = await r.json();
      if (
        result.gstin !== gstin ||
        typeof result.legalName !== "string" ||
        !result.legalName.trim() ||
        typeof result.tradeName !== "string" ||
        typeof result.status !== "string"
      )
        throw new Error();
      if (!controller.signal.aborted) set(result);
    } catch {
      if (!controller.signal.aborted) fail(true);
    } finally {
      active.current = undefined;
      if (!controller.signal.aborted) wait(false);
    }
  }
  if (status !== "ready") return null;
  return (
    <div className="grid gap-2 rounded-lg bg-quiet p-3 text-[13px]" aria-live="polite">
      {registration ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 wrap-anywhere">
            <strong>{registration.legalName}</strong>
            <p>
              {registration.tradeName && registration.tradeName !== registration.legalName
                ? registration.tradeName + " · "
                : ""}
              {registration.status} · Sandbox.co.in
            </p>
          </div>
          {name !== registration.legalName && registration.legalName.length <= 160 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => apply(registration.legalName)}
            >
              Use legal name
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <p>Send this GSTIN to Sandbox.co.in for a registration check. Charges may apply.</p>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={check}>
              {busy ? "Checking…" : "Approve lookup"}
            </Button>
          </div>
          {failed && (
            <p role="alert">
              Lookup unavailable. Check your connection and credentials, or continue manually.
            </p>
          )}
        </>
      )}
    </div>
  );
}
