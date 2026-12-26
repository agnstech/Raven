import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { ErrorNote, labelClass, panel, useConfirmation } from "./Common";
import { ControlSelect } from "./ControlSelect";
import type { Books } from "./books";
import { roleLabels, type Member } from "./members";

export function TeamAccounts({ books }: { books: Books }) {
  const [members, setMembers] = useState<Member[]>();
  const [editing, setEditing] = useState<Member | "create">();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const confirmation = useConfirmation();
  const member = editing === "create" ? undefined : editing;
  const company = (id: string) => books.companies.find((item) => item.id === id);

  const load = useCallback(async (body?: object, message = "", signal?: AbortSignal) => {
    try {
      const timeout = AbortSignal.timeout(12000);
      const response = await fetch("/api/members", {
        headers: { "Content-Type": "application/json", "X-Aara": "1" },
        cache: "no-store",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        ...(body && { method: "POST", body: JSON.stringify(body) }),
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data))
        throw new Error(data?.error || "Unable to load team accounts.");
      if (signal?.aborted) return;
      setMembers(data);
      if (body) window.dispatchEvent(new Event("raven-team-updated"));
      setEditing(undefined);
      setNotice(message);
    } catch (err) {
      if (!signal?.aborted)
        setError(err instanceof Error ? err.message : "Unable to update team accounts.");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // oxlint-disable-next-line react/set-state-in-effect -- load updates state only after the fetch settles.
    void load(undefined, "", controller.signal);
    return () => controller.abort();
  }, [load]);

  function request(body?: object, message = "") {
    setBusy(true);
    setError("");
    setNotice("");
    return load(body, message);
  }

  function open(next?: Member | "create") {
    setEditing(next);
    setError("");
    setNotice("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const username = member?.username ?? String(data.get("username") ?? "");
    const password = data.get("password");
    const companyId = String(data.get("companyId") ?? "");
    const role = data.get("role");
    if (!member && (!/^[a-zA-Z0-9._-]{3,40}$/.test(username) || username.toLowerCase() === "owner"))
      return setError("Choose a valid username. Owner is reserved.");
    if (!company(companyId)) return setError("Choose an available company.");
    if (password !== data.get("repeat")) return setError("Passphrases do not match.");
    if (member) {
      if (member.companyId === companyId && member.role === role && !password)
        return setError("Change the role, company or passphrase before saving.");
      void request(
        { action: "update", id: member.id, role, companyId, ...(password && { password }) },
        `Updated ${username} and signed them out.`,
      );
    } else {
      void request({ action: "create", username, role, companyId, password }, `Added ${username}.`);
    }
  }

  return (
    <section className={panel + " grid gap-3 p-5"} aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Team accounts</h2>
        {!editing && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void request()}>
              {busy ? "Updating…" : "Refresh"}
            </Button>
            <Button
              size="sm"
              disabled={busy || !members || !books.companies.length}
              onClick={() => open("create")}
            >
              Add account
            </Button>
          </div>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        An owner passphrase is required. All roles can read and export the entire assigned company.
        Viewers have read-only access. Entry clerks can also save sales and purchase drafts.
        Accountants can post transactions and manage contacts and stock. Only the owner can manage
        company settings, opening vouchers, locks, backups, AI and integrations.
      </p>
      {!books.companies.length && <p>Create a company before adding accounts.</p>}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {editing ? (
        <form className="grid gap-3" onSubmit={save}>
          <h3 className="break-all font-medium">
            {member ? `Edit ${member.username}` : "New team account"}
          </h3>
          {!member && (
            <label className={labelClass}>
              Username
              <Input
                nativeInput
                name="username"
                autoComplete="off"
                required
                minLength={3}
                maxLength={40}
              />
              <span className="text-xs text-muted-foreground">
                Use 3–40 English letters, digits, periods, underscores or hyphens. Owner is
                reserved.
              </span>
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              Role
              <ControlSelect name="role" defaultValue={member?.role ?? "viewer"} disabled={busy}>
                {Object.entries(roleLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </ControlSelect>
            </label>
            <label className={labelClass}>
              Company
              <ControlSelect
                name="companyId"
                defaultValue={member?.companyId ?? books.company?.id ?? ""}
                disabled={busy}
              >
                {member && !company(member.companyId) && (
                  <option value={member.companyId} disabled>
                    Choose company
                  </option>
                )}
                {books.companies.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </ControlSelect>
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Use 12–256 characters.
            {member &&
              " Leave both fields blank to keep the current passphrase. Saving changes signs this user out."}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {["password", "repeat"].map((name) => (
              <label key={name} className={labelClass}>
                {name === "password" ? "New passphrase" : "Confirm passphrase"}
                <Input
                  nativeInput
                  name={name}
                  type="password"
                  autoComplete="new-password"
                  required={!member}
                  minLength={12}
                  maxLength={256}
                />
              </label>
            ))}
          </div>
          <ErrorNote text={error} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Saving…" : member ? "Save changes" : "Create account"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => open()}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <ErrorNote text={error} />
          {members?.length === 0 && <p className="text-sm">No team accounts yet.</p>}
          <ul className="max-h-72 divide-y divide-border overflow-y-auto">
            {members?.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 break-words text-sm">
                  <strong className="break-all font-medium">{item.username}</strong>
                  <p className="text-xs text-muted-foreground">
                    {roleLabels[item.role]} ·{" "}
                    {company(item.companyId)?.name ?? "Unavailable company"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-label={`Edit ${item.username}`}
                    onClick={() => open(item)}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    disabled={busy}
                    aria-label={`Remove ${item.username}`}
                    onClick={() =>
                      confirmation.request({
                        title: `Remove ${item.username}?`,
                        description: "This will sign them out and remove their access to Raven.",
                        action: "Remove account",
                        destructive: true,
                        onConfirm: () =>
                          void request(
                            { action: "remove", id: item.id },
                            `Removed ${item.username}.`,
                          ),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {confirmation.dialog}
    </section>
  );
}
