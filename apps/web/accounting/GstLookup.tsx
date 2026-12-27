import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SignedInOwner } from "./AccessPanel";
import type { Company } from "./books";
import { labelClass } from "./Common";

export async function gstRequest<T>(
  companyId: string,
  action: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(55000);
  const result = await fetch("/api/gst?companyId=" + encodeURIComponent(companyId), {
    method: "POST",
    headers: { "X-Aara": "1", "X-Raven-User": "owner", "Content-Type": "application/json" },
    redirect: "error",
    cache: "no-store",
    body: JSON.stringify({ ...input, action }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(() => {
    throw new Error(
      action === "generate"
        ? "Connection interrupted. Check the portal before submitting again."
        : "Cannot reach Raven. Check the connection and try again.",
    );
  });
  const data = await result.json();
  if (!result.ok) throw new Error(data.error || "Could not complete the GST request.");
  return data as T;
}

type Status = { provider: "gstinapi" | "sandbox" | "none"; supported: boolean; sandbox: boolean };
function useGstStatus(companyId: string) {
  const owner = useContext(SignedInOwner);
  const [status, setStatus] = useState<Status>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!owner) return;
    const ctrl = new AbortController();
    const update = () => {
      fail(false);
      retry((n) => n + 1);
    };
    window.addEventListener("raven-gst-change", update);
    void gstRequest<Status>(companyId, "status", {}, ctrl.signal).then(
      (value) => {
        if (!ctrl.signal.aborted) setStatus(value);
      },
      () => {
        if (!ctrl.signal.aborted) fail(true);
      },
    );
    return () => {
      ctrl.abort();
      window.removeEventListener("raven-gst-change", update);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry explicitly requests fresh connection status.
  }, [companyId, owner, attempt]);
  return {
    owner,
    status: owner ? status : undefined,
    setStatus,
    failed,
    refresh: () => {
      fail(false);
      retry((n) => n + 1);
    },
  };
}

export function GstConnection({ company, unlock }: { company: Company; unlock: () => void }) {
  const { owner, status, setStatus, failed, refresh } = useGstStatus(company.id);
  const [busy, setBusy] = useState(false);
  const [mode, choose] = useState<"replace" | "disconnect">();
  const [error, fail] = useState("");
  const saved = status?.provider === "gstinapi";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const removing = mode === "disconnect";
    const key = removing ? undefined : String(new FormData(form).get("gstKey") ?? "").trim();
    form.reset();
    setBusy(true);
    fail("");
    try {
      setStatus(
        await gstRequest<Status>(company.id, removing ? "disconnect" : "connect", {
          approved: true,
          key,
        }),
      );
      window.dispatchEvent(new Event("raven-gst-change"));
      choose(undefined);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Check your connection and retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4 text-[13px] leading-5">
      <section className="grid gap-4 rounded-xl border border-border p-5">
        <header className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">GSTINAPI.in</h2>
            <p className="text-muted-foreground">
              {company.name} · {company.taxId || "No GSTIN"}
            </p>
          </div>
          {saved && <span className="rounded-md bg-quiet px-2 py-1">Key saved</span>}
        </header>
        <p>
          Check registrations in Contacts and create a road e-way bill from a registered invoice.
          Each live request needs your approval and may use provider credits.
        </p>
        {!owner ? (
          <div>
            <Button size="sm" variant="outline" onClick={unlock}>
              Set an owner passphrase
            </Button>
          </div>
        ) : failed ? (
          <div role="alert">
            Could not read the GST connection.{" "}
            <Button size="sm" variant="outline" onClick={refresh}>
              Retry
            </Button>
          </div>
        ) : !status ? (
          <p>Checking connection…</p>
        ) : !status.supported && !saved ? (
          <p>Saving a key requires Windows data protection.</p>
        ) : saved && !mode ? (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => choose("replace")}>
              Replace key
            </Button>
            <Button size="sm" variant="ghost-muted" onClick={() => choose("disconnect")}>
              Disconnect
            </Button>
          </div>
        ) : (
          <form className="grid gap-3" autoComplete="off" onSubmit={submit}>
            {mode === "disconnect" ? (
              <p>
                Remove this company’s saved key?
                {status.sandbox ? " Sandbox.co.in will remain available for approved lookups." : ""}
              </p>
            ) : (
              <>
                <label className={labelClass}>
                  API key
                  <Input
                    nativeInput
                    name="gstKey"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    maxLength={400}
                    disabled={busy}
                    placeholder="Paste your GSTINAPI.in key"
                  />
                </label>
                <p className="text-muted-foreground">
                  Raven verifies the key with a sample GSTIN and protects it under your Windows
                  account. The key stays out of Chat and exported books.
                </p>
              </>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                type="submit"
                size="sm"
                disabled={busy}
                variant={mode === "disconnect" ? "destructive-outline" : "default"}
              >
                {busy ? "Please wait…" : mode === "disconnect" ? "Remove key" : "Verify and save"}
              </Button>
              {mode && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    choose(undefined);
                    fail("");
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        )}
        {status?.provider === "sandbox" && (
          <p className="text-muted-foreground">
            Sandbox.co.in is configured on this server for approved lookups. Saving a key switches
            this company to GSTINAPI.in.
          </p>
        )}
      </section>
      <section className="grid gap-1 px-1">
        <h3 className="font-medium">E-way bills from an IRN</h3>
        <p className="text-muted-foreground">
          Open an issued sale in E-invoice &amp; e-way bills. You’ll need the e-invoice API username
          and password for this GSTIN. Never enter your portal login.
        </p>
        <div className="flex gap-4">
          <a
            href="https://www.gstinapi.in/e-way-bill-e-invoice-api-credentials"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            Credential setup
          </a>
          <a
            href="https://www.gstinapi.in/docs"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            Provider documentation
          </a>
        </div>
      </section>
    </div>
  );
}
type Registration = { gstin: string; legalName: string; tradeName: string; status: string };
export function GstLookup({
  companyId,
  gstin,
  name,
  apply,
  chat,
}: {
  companyId: string;
  gstin: string;
  name?: string;
  apply?: (name: string) => void;
  chat?: {
    setup: () => void;
    done: (result: Registration, provider: string, elapsed: number) => void;
  };
}) {
  const { owner, status, failed: unavailable } = useGstStatus(companyId);
  const [registration, set] = useState<Registration>();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  const provider = status?.provider === "sandbox" ? "Sandbox.co.in" : "GSTINAPI.in";
  async function check() {
    if (active.current) return;
    const started = performance.now();
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    fail(false);
    try {
      const result = await gstRequest<Registration>(
        companyId,
        "lookup",
        { gstin, approved: true, provider: status?.provider },
        controller.signal,
      );
      if (
        result.gstin !== gstin ||
        typeof result.legalName !== "string" ||
        !result.legalName.trim() ||
        typeof result.tradeName !== "string" ||
        typeof result.status !== "string"
      )
        throw new Error();
      if (!controller.signal.aborted) {
        if (chat) chat.done(result, provider, Math.round(performance.now() - started));
        else set(result);
      }
    } catch {
      if (!controller.signal.aborted) fail(true);
    } finally {
      active.current = undefined;
      if (!controller.signal.aborted) wait(false);
    }
  }
  if (!status || status.provider === "none") {
    if (!chat) return null;
    if (owner && !unavailable && !status) return <p role="status">Checking connection…</p>;
    return (
      <div className="grid gap-3">
        <p>
          {unavailable
            ? "Could not read GST settings."
            : "Set up a GST provider to verify this registration."}
        </p>
        <Button size="sm" variant="outline" onClick={chat.setup}>
          Open GST settings
        </Button>
      </div>
    );
  }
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
              {registration.status} · {provider}
            </p>
          </div>
          {apply && name !== registration.legalName && registration.legalName.length <= 160 && (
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
            <p>Send this GSTIN to {provider} for a registration check. Charges may apply.</p>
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
