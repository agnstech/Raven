import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { LockKeyhole, Monitor, Plug } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Brand,
  Copy,
  ErrorNote,
  labelClass,
  Modal,
  panel,
  useCopy,
  useConfirmation,
} from "./Common";
import { clientConfig, type Client } from "./assistant/clientConfig";
import { ControlSelect } from "./ControlSelect";
import { idleMinutes, type AccessStatus } from "./idleLock";
import type { WorkspaceSession } from "./ownerSessions";
import { roleLabels, type Member } from "./members";
import type { Books } from "./books";

const IdleMinutes = createContext(0);
const ServiceMode = createContext(false);
export const SignedInOwner = createContext(false);
export const TeamMember = createContext<Member | undefined>(undefined);
const resume = "raven-stay-unlocked";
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
function changed(locked = false) {
  const stream = new BroadcastChannel(channel);
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is scoped to the current origin.
  stream.postMessage(locked ? "locked" : "check");
  stream.close();
  window.dispatchEvent(new CustomEvent(channel, { detail: locked }));
}
function showExpiryCover(node: HTMLDialogElement | null) {
  if (!node) return;
  node.showModal();
  return () => node.close();
}

function resumeSession() {
  window.dispatchEvent(new Event(resume));
}

function Passphrase({ action, done }: { action: Change; done?: () => void }) {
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
      const username = String(data.get("username") ?? "").trim();
      await api("/api/access", {
        action,
        password,
        next: value,
        ...(username ? { username } : {}),
      });
      form.reset();
      changed();
      done?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save access settings.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="grid w-full gap-4" onSubmit={submit}>
      {action === "unlock" && (
        <label className={labelClass}>
          Username
          <Input
            nativeInput
            name="username"
            placeholder="Owner"
            autoComplete="username"
            maxLength={40}
          />
          <span className="text-xs text-muted-foreground">Leave blank to sign in as owner.</span>
        </label>
      )}
      {next && (
        <p className="text-sm text-muted-foreground">
          Use at least 12 characters. Store this passphrase securely. It protects access to all
          companies on this server. Configure live encryption separately below. Browser history
          stays outside the encrypted books.
        </p>
      )}
      {action === "disable" && (
        <p>
          Removing the passphrase revokes assistant keys, removes saved GST API keys and restores
          open access on this PC.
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
  const [checkingExpiry, setCheckingExpiry] = useState(false);
  const [minutes, setMinutes] = useState(0);
  const [service, setService] = useState(false);
  const [owner, setOwner] = useState(false);
  const [member, setMember] = useState<Member>();
  const staff = !!member;
  const [seconds, warn] = useState(0);
  const [canExtend, setCanExtend] = useState(false);
  useEffect(() => {
    const stream = new BroadcastChannel(channel);
    let id = 0;
    let deadline = 0;
    let sent = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = false;
    let dismissed = false;
    let checking = false;
    function tick() {
      clearTimeout(timer);
      if (!deadline) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        // A sleeping tab can miss an extension in another tab. Cover the books immediately,
        // but don't destroy unsaved edits until the server confirms the session has ended.
        deadline = 0;
        active = false;
        checking = true;
        setCheckingExpiry(true);
        warn(0);
        check();
        return;
      }
      const warning = remaining <= 30_000;
      warn(warning && !dismissed ? Math.ceil(remaining / 1000) : 0);
      timer = setTimeout(tick, warning ? Math.min(1000, remaining) : remaining - 30_000);
    }
    async function sync(activity: boolean) {
      const current = ++id;
      const started = Date.now();
      try {
        const data = await api<AccessStatus>(
          "/api/access",
          activity ? { action: "activity" } : undefined,
        );
        if (id === current) {
          checking = false;
          setCheckingExpiry(false);
          lock(data.locked);
          fail(false);
          setService(data.service === true);
          setOwner(data.enabled && !data.locked && !data.member);
          setMember(data.member);
          setMinutes(data.idleMinutes);
          setCanExtend(data.canExtend);
          active = data.idleMinutes > 0 && data.canExtend;
          deadline = data.remainingMs ? started + data.remainingMs : 0;
          if (!deadline || data.remainingMs > 30_000 || active) dismissed = false;
          if (!deadline) warn(0);
          tick();
          if (activity) {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is scoped to the current origin.
            stream.postMessage("activity");
          }
        }
      } catch {
        if (id !== current) return;
        if (activity) check();
        else fail(true);
      }
    }
    function check() {
      void sync(false);
    }
    function refresh(event: Event) {
      if (event instanceof CustomEvent && event.detail === true) {
        active = false;
        deadline = 0;
        checking = false;
        clearTimeout(timer);
        setCheckingExpiry(false);
        lock(true);
        warn(0);
      }
      check();
    }
    function wake() {
      if (deadline && Date.now() >= deadline) tick();
      else check();
    }
    function extend() {
      if (checking) {
        fail(false);
        check();
        return;
      }
      if (!active) {
        dismissed = true;
        warn(0);
        return;
      }
      sent = Date.now();
      void sync(true);
    }
    function interact(event: Event) {
      if (!deadline || !event.isTrusted) return;
      const now = Date.now();
      if (now >= deadline) {
        tick();
        return;
      }
      // Record occasional activity even when the 12-hour limit is the only deadline.
      if (deadline - now > 30_000 && now - sent >= (active ? 5_000 : 60_000)) {
        sent = now;
        void sync(true);
      }
    }
    check();
    const poll = setInterval(check, staff ? 10000 : 60000);
    stream.onmessage = ({ data }) => {
      if (data === "activity") check();
      else window.dispatchEvent(new CustomEvent(channel, { detail: data === "locked" }));
    };
    const events = ["pointerdown", "pointermove", "keydown", "input", "wheel"];
    for (const event of events)
      window.addEventListener(event, interact, { capture: true, passive: true });
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener(resume, extend);
    window.addEventListener(channel, refresh);
    return () => {
      id++;
      stream.close();
      clearTimeout(timer);
      clearInterval(poll);
      for (const event of events) window.removeEventListener(event, interact, true);
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", wake);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener(resume, extend);
      window.removeEventListener(channel, refresh);
    };
  }, [staff]);
  useEffect(() => {
    if (locked) document.title = "Locked · Raven";
  }, [locked]);
  if (locked === false)
    return (
      <IdleMinutes value={minutes}>
        <ServiceMode value={service}>
          <SignedInOwner value={owner}>
            <TeamMember
              key={member ? [member.id, member.companyId, member.role].join(":") : "owner"}
              value={member}
            >
              {children}
            </TeamMember>
          </SignedInOwner>
        </ServiceMode>
        {checkingExpiry && (
          <dialog
            aria-label="Raven access check"
            className="max-w-[320px] gap-4 rounded-xl border border-border bg-background p-5 text-foreground backdrop:bg-background open:grid"
            onCancel={(event) => event.preventDefault()}
            ref={showExpiryCover}
          >
            <p role="status">{failed ? "Unable to reach Raven." : "Checking access…"}</p>
            {failed && <Button onClick={resumeSession}>Retry</Button>}
          </dialog>
        )}
        {seconds > 0 && (
          <Modal
            title="Raven will lock soon"
            role="alertdialog"
            descriptionId="idle-warning"
            close={resumeSession}
          >
            <p id="idle-warning" className="mb-4 text-sm">
              {canExtend ? "You’ve been inactive." : "Your 12-hour session is ending."} Raven locks
              in <span className="tabular-nums">{seconds}</span>{" "}
              {seconds === 1 ? "second" : "seconds"}. Unsaved edits may be lost.
            </p>
            <Button onClick={resumeSession}>
              {canExtend ? "Stay unlocked" : "Return to work"}
            </Button>
          </Modal>
        )}
      </IdleMinutes>
    );
  return (
    <main className="grid min-h-dvh place-items-center">
      <section className={panel + " grid w-[min(385px,94vw)] gap-6 p-7"}>
        <Brand />
        {failed ? (
          <>
            <p>Unable to reach Raven. Check the local server.</p>
            <Button onClick={() => location.reload()}>Retry</Button>
          </>
        ) : locked ? (
          <Passphrase action="unlock" />
        ) : (
          <p>Opening Raven…</p>
        )}
      </section>
    </main>
  );
}

export function SignOut() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const confirmation = useConfirmation();
  async function signOut() {
    setPending(true);
    try {
      await api("/api/access", { action: "signOut" });
      changed(true);
    } catch {
      setPending(false);
      setError("Couldn’t sign out. Check the server and retry.");
      changed();
    }
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          confirmation.request({
            title: "Sign out of this browser?",
            description:
              "Unsaved work in this browser’s Raven tabs will be lost. Other browser sessions will stay signed in.",
            action: "Sign out",
            onConfirm: () => void signOut(),
          })
        }
      >
        Sign out
      </Button>
      {confirmation.dialog}
      {error && (
        <Modal title="Sign out failed" close={() => setError("")}>
          <ErrorNote text={error} />
        </Modal>
      )}
    </>
  );
}

const sessionTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

function ActiveSessions({ companies }: Pick<Books, "companies">) {
  const [sessions, setSessions] = useState<WorkspaceSession[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const confirmation = useConfirmation();
  const request = useRef(0);
  const load = useCallback(async (id?: string) => {
    const version = ++request.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const list = await api<WorkspaceSession[]>("/api/sessions", id ? { id } : undefined);
      if (request.current !== version) return;
      setSessions(list);
      if (id) setNotice("Session signed out. You’re still signed in here.");
    } catch (err) {
      if (request.current === version) {
        setSessions([]);
        setError(err instanceof Error ? err.message : "Unable to load sessions. Try refreshing.");
      }
    } finally {
      if (request.current === version) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const refresh = () => void load();
    refresh();
    window.addEventListener(channel, refresh);
    window.addEventListener("raven-team-updated", refresh);
    return () => {
      request.current++;
      window.removeEventListener(channel, refresh);
      window.removeEventListener("raven-team-updated", refresh);
    };
  }, [load]);

  return (
    <section className={panel + " grid gap-3 p-5"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <Monitor size={16} />
          Active sessions
        </h2>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
          {busy ? "Updating…" : "Refresh"}
        </Button>
      </div>
      <ErrorNote text={error} />
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      <ul className="max-h-72 divide-y divide-border overflow-y-auto" aria-busy={busy}>
        {sessions.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="grid min-w-0 gap-1 text-[13px]">
              <strong className="font-medium [overflow-wrap:anywhere]">
                {session.member
                  ? `${session.member.username} · ${roleLabels[session.member.role]} · ${companies.find((c) => c.id === session.member?.companyId)?.name ?? "Company unavailable"}`
                  : session.current
                    ? "Owner · This session"
                    : "Owner · Other session"}
              </strong>
              <p className="flex flex-wrap gap-x-4 text-xs leading-5 text-muted-foreground">
                <span>Signed in {sessionTime.format(session.created)}</span>
                <span>Last activity {sessionTime.format(session.lastActivity)}</span>
                <span>Expires {sessionTime.format(session.expires)}</span>
              </p>
            </div>
            {!session.current && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                aria-label={`Sign out ${session.member?.username ?? "owner"} session started ${sessionTime.format(session.created)}`}
                onClick={() =>
                  confirmation.request({
                    title: "Sign out this session?",
                    description: `This will end the ${session.member?.username ?? "owner"} session started on ${sessionTime.format(session.created)}. Unsaved edits there may be lost. Other sessions will stay signed in.`,
                    action: "Sign out",
                    destructive: true,
                    onConfirm: () => void load(session.id),
                  })
                }
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      {confirmation.dialog}
    </section>
  );
}

export function AccessPanel(props: {
  id: string;
  connections: boolean;
  companies: Books["companies"];
}) {
  return <CompanyAccess key={props.id} {...props} />;
}

function PrivateKey({ value }: { value: string }) {
  const { copy, done, dialog } = useCopy(value, "Copy private MCP key");
  return (
    <div className="grid justify-items-start gap-2 rounded-lg bg-quiet p-3">
      <p>
        Save this key securely before closing. Raven cannot show it again. Clear your clipboard
        after setup.
      </p>
      <Button size="sm" onClick={copy}>
        {done ? "Key copied" : "Copy private key"}
      </Button>
      {dialog}
    </div>
  );
}

function CompanyAccess({
  id,
  connections,
  companies,
}: {
  id: string;
  connections: boolean;
  companies: Books["companies"];
}) {
  const minutes = useContext(IdleMinutes);
  const service = useContext(ServiceMode);
  const [info, setInfo] = useState<Connection>();
  const [error, setError] = useState("");
  const [key, setKey] = useState("");
  const [dialog, open] = useState<Change | "rotate" | "revoke" | "config">();
  const [pending, setPending] = useState(false);
  async function setIdle(next: number) {
    setPending(true);
    setError("");
    try {
      await api("/api/access", { action: "idle", next });
      changed();
    } catch {
      setError("Couldn’t save the inactivity timeout. Check Raven and try again.");
    } finally {
      setPending(false);
    }
  }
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
    setPreview(false);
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
        changed(true);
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
  const [preview, setPreview] = useState(false);
  const [client, setClient] = useState<Client>("vscode");
  const companyName = companies.find((company) => company.id === id)?.name ?? id;
  const config = info
    ? clientConfig(
        client,
        id,
        import.meta.env.DEV
          ? "43771"
          : location.port || (location.protocol === "https:" ? "443" : "80"),
        info.command,
        info.adapter,
        info.enabled,
      )
    : "";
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
                  ? "Locks on restart or after 12 hours. Save edits before locking all sessions."
                  : "Anyone with access to this PC can open these books. Set one passphrase for all companies."}
              </p>
              {service && (
                <p className="text-xs leading-5 text-muted-foreground">
                  Service mode requires a passphrase.
                </p>
              )}
              {info.enabled && (
                <div className="rs-idle grid gap-1.5">
                  <label className={labelClass}>
                    Lock after inactivity
                    <ControlSelect
                      aria-label="Lock after inactivity"
                      disabled={pending}
                      value={minutes}
                      onChange={(e) => void setIdle(Number(e.target.value))}
                    >
                      {idleMinutes.map((m) => (
                        <option key={m} value={m}>
                          {m ? m + " minutes" : "Off"}
                        </option>
                      ))}
                    </ControlSelect>
                  </label>
                  <p className="text-xs leading-5 text-muted-foreground">
                    All companies share this timer. Activity in any tab resets it. Raven warns you
                    30 seconds before locking.
                  </p>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {info.enabled && <SignOut />}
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
                {info.enabled && !service && (
                  <Button variant="ghost-muted" size="sm" onClick={() => open("disable")}>
                    Remove
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {!connections && info?.enabled && <ActiveSessions companies={companies} />}
      {connections && info && (
        <div className={panel + " grid gap-3 p-5"}>
          <h2 className="flex items-center gap-2 font-semibold">
            <Plug size={17} />
            Connect an assistant
          </h2>
          <p className="text-[13px] leading-5 text-muted-foreground">
            Read-only reports for <strong>{companyName}</strong>. Only connect trusted clients. They
            may send financial data to their providers.
          </p>
          <p className="text-sm font-medium">
            {info.enabled
              ? info.active
                ? "Key active"
                : "No active key"
              : "Open local access · No key required"}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Company ID</span>
            <code className="break-all text-xs">{id}</code>
            <Copy value={id} />
          </div>
          <div className="flex flex-wrap gap-2">
            {(!info.enabled || info.active) && (
              <Button size="sm" onClick={() => open("config")}>
                Set up MCP
              </Button>
            )}
            {info.enabled && (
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
            )}
          </div>
        </div>
      )}
      {dialog === "config" ? (
        <Modal title="MCP configuration" close={close} wide>
          <div className="grid gap-4 text-sm leading-5">
            <strong>Read-only · {companyName}</strong>
            {key && <PrivateKey value={key} />}
            <label className={labelClass}>
              1. Choose a local client
              <ControlSelect
                value={client}
                onChange={(event) => setClient(event.target.value as Client)}
              >
                <option value="vscode">VS Code (user MCP configuration)</option>
                <option value="desktop">Desktop client (mcpServers)</option>
              </ControlSelect>
            </label>
            <p>
              2.{" "}
              {client === "vscode"
                ? "Run MCP: Open User Configuration in VS Code."
                : "Open your desktop client’s local MCP settings."}{" "}
              Merge the JSON into your existing configuration. The file contains no private key.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a
                className="font-medium underline underline-offset-4"
                download={client === "vscode" ? "mcp.json" : "raven-mcp.json"}
                href={"data:application/json;charset=utf-8," + encodeURIComponent(config)}
              >
                Download JSON
              </a>
              <Copy value={config} />
              <Button
                size="sm"
                variant="outline"
                aria-expanded={preview}
                onClick={() => setPreview(!preview)}
              >
                {preview ? "Hide configuration" : "Preview configuration"}
              </Button>
            </div>
            {preview && (
              <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-quiet p-3 text-xs whitespace-pre-wrap break-all">
                {config}
              </pre>
            )}
            <p>
              3.{" "}
              {info?.enabled
                ? client === "vscode"
                  ? "Start the server in VS Code and paste your key into the masked prompt. Requires local input support."
                  : "Use your client’s secret settings to pass the key as RAVEN_ACCESS_KEY to this server only. Restart the client."
                : "Reload your client. Open local access needs no key."}
            </p>
            <p>
              4. Keep Raven running on this PC. Ask for aara_summary and check that the company ID
              matches <code className="break-all">{id}</code>.
            </p>
          </div>
        </Modal>
      ) : dialog === "rotate" || dialog === "revoke" ? (
        <Modal
          title={dialog === "revoke" ? "Revoke MCP access?" : "Create a read-only MCP key?"}
          close={close}
        >
          <p className="mb-5 text-sm">
            {dialog === "revoke" ? "Revoke the key for " : "Create a private key for "}
            <strong>{companyName}</strong>?
            {info?.active && " Clients using the current key will lose access immediately."}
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
