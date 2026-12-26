import { useEffect, useState, type ReactNode, type FormEvent } from "react";
import { LockKeyhole, Plug } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Brand, Copy, ErrorNote, labelClass, Modal, panel } from "./Common";

type Access = { enabled: boolean; locked: boolean };
type Connection = { enabled: boolean; active: boolean; command: string; adapter: string };
type Change = "enable" | "change" | "disable" | "unlock";
const titles = {
  enable: "Set passphrase",
  change: "Change passphrase",
  disable: "Remove passphrase",
  unlock: "Unlock Raven",
};
const channel = "raven-access";
async function api<T>(path: string, data?: object): Promise<T> {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", "X-Aara": "1" },
    redirect: "error",
    cache: "no-store",
    ...(data ? { method: "POST", body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(12000),
  });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error ?? "Unable to reach Raven.");
  return value;
}
function changed() {
  const stream = new BroadcastChannel(channel);
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is scoped to the current origin.
  stream.postMessage("check");
  stream.close();
  window.dispatchEvent(new Event(channel));
}
function Passphrase({ action, done }: { action: Change; done: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const next = action === "enable" || action === "change";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const password = data.get("password");
    const value = data.get("next");
    if (next && data.get("repeat") !== value) return setError("Passphrases don’t match.");
    setBusy(true);
    setError("");
    try {
      await api("/api/access", { action, password, next: value });
      form.reset();
      changed();
      done();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save access settings.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="grid w-full gap-4" onSubmit={submit}>
      {next && (
        <p className="text-sm text-muted-foreground">
          Use at least 12 characters. Store this passphrase securely. It protects access to all
          companies on this server. The database files and browser history remain unencrypted.
        </p>
      )}
      {action === "disable" && (
        <p>
          Removing the passphrase revokes all assistant keys and restores open access on this PC.
        </p>
      )}
      {action !== "enable" && (
        <label className={labelClass}>
          Passphrase
          <Input
            nativeInput
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={256}
          />
        </label>
      )}
      {next && (
        <>
          <label className={labelClass}>
            New passphrase
            <Input
              nativeInput
              type="password"
              name="next"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={256}
            />
          </label>
          <label className={labelClass}>
            Repeat passphrase
            <Input
              nativeInput
              type="password"
              name="repeat"
              autoComplete="new-password"
              required
              maxLength={256}
            />
          </label>
        </>
      )}
      <ErrorNote text={error} />
      <Button type="submit" disabled={busy}>
        {busy ? "Checking…" : titles[action]}
      </Button>
    </form>
  );
}

export function AccessGate({ children }: { children: ReactNode }) {
  const [locked, lock] = useState<boolean>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const stream = new BroadcastChannel(channel);
    let id = 0;
    async function check() {
      const current = ++id;
      try {
        const data = await api<Access>("/api/access");
        if (id === current) {
          lock(data.locked);
          fail(false);
        }
      } catch {
        if (id === current) fail(true);
      }
    }
    void check();
    const timer = setInterval(check, 60000);
    stream.onmessage = check;
    window.addEventListener("focus", check);
    window.addEventListener(channel, check);
    return () => {
      id++;
      stream.close();
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener(channel, check);
    };
  }, []);
  useEffect(() => {
    if (locked) document.title = "Locked · Raven";
  }, [locked]);
  if (locked === false) return children;
  return (
    <main className="grid min-h-dvh place-items-center">
      <section className={panel + " grid w-[385px] gap-6 p-7"}>
        <Brand />
        {failed ? (
          <>
            <p>Unable to reach Raven. Check the local server.</p>
            <Button onClick={() => location.reload()}>Retry</Button>
          </>
        ) : locked ? (
          <Passphrase action="unlock" done={() => lock(false)} />
        ) : (
          <p>Opening Raven…</p>
        )}
      </section>
    </main>
  );
}

export function AccessPanel({ id, connections }: { id: string; connections: boolean }) {
  const [info, setInfo] = useState<Connection>();
  const [error, setError] = useState("");
  const [key, setKey] = useState("");
  const [dialog, open] = useState<Change | "rotate" | "revoke" | "config">();
  const [pending, setPending] = useState(false);
  const url = "/api/connections?companyId=" + encodeURIComponent(id);
  useEffect(() => {
    let live = true;
    function refresh() {
      void api<Connection>(url).then(
        (v) => {
          if (live) {
            setInfo(v);
            setKey("");
            setError("");
          }
        },
        () => {
          if (live) setError("Unable to load connection settings.");
        },
      );
    }
    refresh();
    window.addEventListener(channel, refresh);
    return () => {
      live = false;
      window.removeEventListener(channel, refresh);
    };
  }, [url]);
  function close() {
    if (pending) return;
    open(undefined);
    setKey("");
  }
  async function update(action: "lock" | "rotate" | "revoke") {
    setPending(true);
    setError("");
    try {
      if (action === "lock") {
        await api("/api/access", { action });
        changed();
        return;
      }
      const result = await api<{ key: string }>(url, { action });
      setKey(result.key);
      setInfo((i) => (i ? { ...i, active: !!result.key } : i));
      open(result.key ? "config" : undefined);
    } catch {
      close();
      setError("Couldn’t change access. Check the server and try again.");
    } finally {
      setPending(false);
    }
  }
  const config = JSON.stringify(
    {
      mcpServers: {
        raven: {
          command: info?.command,
          args: [info?.adapter],
          env: {
            AARA_COMPANY_ID: id,
            RAVEN_PORT: location.port || "80",
            ...(info?.enabled ? { RAVEN_ACCESS_KEY: key } : {}),
          },
        },
      },
    },
    null,
    2,
  );
  return (
    <>
      {connections && error && <ErrorNote text={error} />}
      {!connections && (
        <div className={panel + " grid gap-3 p-5"}>
          <h2 className="flex items-center gap-2 font-semibold">
            <LockKeyhole size={16} />
            Local access
          </h2>
          <ErrorNote text={error} />
          {info && (
            <>
              <p className="text-[13px] leading-5 text-muted-foreground">
                {info.enabled
                  ? "Raven locks on server restart or after 12 hours. Locking closes all open Raven sessions. Save your edits first."
                  : "Anyone with access to this PC can open these books. Set one passphrase for all companies."}
              </p>
              <div className="flex flex-wrap gap-2">
                {info.enabled && (
                  <Button size="sm" disabled={pending} onClick={() => void update("lock")}>
                    Lock now
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => open(info.enabled ? "change" : "enable")}
                >
                  {info.enabled ? "Change passphrase" : "Set passphrase"}
                </Button>
                {info.enabled && (
                  <Button variant="ghost-muted" size="sm" onClick={() => open("disable")}>
                    Remove
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {connections && info && (
        <div className={panel + " grid gap-3 p-5"}>
          <h2 className="flex items-center gap-2 font-semibold">
            <Plug size={17} />
            Connect an assistant
          </h2>
          <p className="text-[13px] leading-5 text-muted-foreground">
            Connect an MCP client to read this company’s reports. Only share access with trusted
            clients. They can send financial data to their providers.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all text-xs">{id}</code>
            <Copy value={id} />
          </div>
          <div className="flex flex-wrap gap-2">
            {info.enabled ? (
              <>
                <Button variant="outline" size="sm" onClick={() => open("rotate")}>
                  {info.active ? "Replace key" : "Create MCP key"}
                </Button>
                {info.active && (
                  <Button variant="ghost-muted" size="sm" onClick={() => open("revoke")}>
                    Revoke
                  </Button>
                )}
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={() => open("config")}>
                Show MCP configuration
              </Button>
            )}
          </div>
        </div>
      )}
      {dialog === "config" ? (
        <Modal title="MCP configuration" close={close} wide>
          <p className="mb-3 text-sm text-muted-foreground">
            {key
              ? "This key is shown once. Keep it private. Replace or revoke it here when needed."
              : "This setup uses open local access. After enabling a passphrase, create a new key here."}{" "}
            Add the Raven entry to your client’s stdio configuration. Keep the local server running.
          </p>
          <pre className="mb-4 max-h-72 overflow-auto rounded-lg bg-quiet p-4 text-xs whitespace-pre-wrap break-all">
            {config}
          </pre>
          <Copy value={config} />
        </Modal>
      ) : dialog === "rotate" || dialog === "revoke" ? (
        <Modal
          title={dialog === "revoke" ? "Revoke MCP access?" : "Create a read-only MCP key?"}
          close={close}
        >
          <p className="mb-5 text-sm">
            This replaces any existing key for this company. Connected clients using the old key
            will lose access immediately.
          </p>
          <Button disabled={pending} onClick={() => void update(dialog)}>
            {dialog === "rotate" ? "Create key" : "Revoke access"}
          </Button>
        </Modal>
      ) : (
        dialog && (
          <Modal title={titles[dialog]} close={close}>
            <Passphrase action={dialog} done={close} />
          </Modal>
        )
      )}
    </>
  );
}
