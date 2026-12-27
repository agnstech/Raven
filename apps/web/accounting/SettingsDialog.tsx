import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Building2,
  Landmark,
  Check,
  ChevronRight,
  FileInput,
  Keyboard,
  Palette,
  Plug,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Unplug,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { GstConnection } from "./GstLookup";
import { AccessPanel, SignedInOwner } from "./AccessPanel";
import { TeamAccounts } from "./TeamAccounts";
import { ProviderSetup } from "./ProviderSetup";
import { ProtectedBackup } from "./ProtectedBackup";
import { BackupStatus } from "./BackupStatus";
import { MigrationHelp } from "./MigrationHelp";
import { CompanyForm } from "./Onboarding";
import { Modal, panel } from "./Common";
import type { Route, ScreenProps } from "./books";
import "./settings.css";

type Section = NonNullable<Extract<Route, { page: "settings" }>["section"]>;
const categories = [
  [
    "general",
    "General",
    SlidersHorizontal,
    "sidebar density navigation entries compact workspace tabs chat startup hidden pages restore defaults",
  ],
  ["shortcuts", "Keyboard shortcuts", Keyboard, "hotkeys keybindings search quick create"],
  [
    "company",
    "Company",
    Building2,
    "business GSTIN address email phone name tax invoice prefix details sales payment terms days due date",
  ],
  ["invoices", "Invoices", Palette, "template style design UPI logo appearance"],
  [
    "import",
    "Import data",
    FileInput,
    "CSV customer supplier contacts opening balances tally busy migration",
  ],
  [
    "providers",
    "AI providers",
    Plug,
    "chat models reasoning defaults accounts profiles codex claude anthropic ollama browser openai compatible",
  ],
  [
    "gstProvider",
    "GST provider",
    Landmark,
    "GSTINAPI.in Sandbox GSTIN lookup API key e-way bills IRN",
  ],
  ["connections", "Connections", Unplug, "MCP access token key integration external AI assistant"],
  [
    "protection",
    "Access & backups",
    ShieldCheck,
    "security lock passphrase password encryption encrypted daily automatic windows download database restore recovery verify team accounts staff users roles accountant clerk viewer sessions sign out",
  ],
] as const;
const groups: Partial<Record<Section, string>> = {
  company: "Business",
  providers: "AI & integrations",
  protection: "Data",
};
const shortcuts = [
  ["Search this company", "Ctrl K"],
  ["Toggle navigation", "Ctrl B"],
  ["Toggle Chat", "Ctrl J"],
  ["Choose a model in Chat", "Ctrl Shift M"],
  ["Open Settings", "Ctrl ,"],
  ["Search within Settings", "/"],
  ["Add a line while editing an item", "Ctrl Enter"],
  ["New sales invoice", "Alt N"],
  ["New purchase bill", "Alt P"],
  ["New voucher", "Alt V"],
  ["Record a receipt or payment", "Alt R"],
] as const;
export type DevicePreferences = {
  compact: boolean;
  tabs: boolean;
  chat: boolean;
  hidden: string[];
};
const defaults: DevicePreferences = { compact: false, tabs: false, chat: false, hidden: [] };
export function readPreferences(): DevicePreferences {
  try {
    const value = JSON.parse(localStorage.getItem("raven.desktop") ?? "null");
    if (value)
      return {
        compact: value.compact === true,
        tabs: value.tabs === true,
        chat: value.chat === true,
        hidden: Array.isArray(value.hidden)
          ? value.hidden.filter((x: unknown) => typeof x === "string")
          : [],
      };
  } catch {
    /* A restricted browser may have no device storage. */
  }
  return defaults;
}
function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="rs-row">
      <div>
        <strong>{title}</strong>
        {hint && <p>{hint}</p>}
      </div>
      {children}
    </div>
  );
}
function Toggle({ label, on, toggle }: { label: string; on: boolean; toggle: () => void }) {
  return (
    <button
      className="rs-toggle"
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={toggle}
    >
      <span />
    </button>
  );
}
function openDialog(node: HTMLDialogElement | null) {
  if (!node) return;
  node.showModal();
  return () => node.close();
}
export function SettingsDialog({
  p,
  initial,
  preferences: pref,
  update,
  entries,
  close,
}: {
  p: ScreenProps;
  initial: Section;
  preferences: DevicePreferences;
  update: (next: DevicePreferences) => void;
  entries: readonly (readonly [string, string, LucideIcon])[];
  close: () => void;
}) {
  const [section, choose] = useState<Section>(initial);
  const owner = useContext(SignedInOwner);
  const [query, search] = useState("");
  const [navigation, showNavigation] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pending, confirm] = useState<{ run: () => void }>();
  const input = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/);
  const items = categories.filter(([, title, , terms]) => {
    const text = (title + " " + terms).toLowerCase();
    return words.every((word) => text.includes(word));
  });
  if (q) {
    items.sort(
      (a, b) => Number(b[1].toLowerCase().includes(q)) - Number(a[1].toLowerCase().includes(q)),
    );
  }
  const label = categories.find(([id]) => id === section)?.[1];

  useLayoutEffect(() => {
    // The navigation scrolls horizontally on narrow screens. Clearing a filter
    // can move the active section several screen widths away.
    nav.current?.querySelector(q ? "button" : `button[data-section="${section}"]`)?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [section, q]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function leave(run: () => void) {
    if (p.busy) return;
    if (dirty) confirm({ run });
    else run();
  }
  function select(id: Section) {
    if (p.busy) return;
    body.current?.scrollTo(0, 0);
    choose(id);
    search("");
  }
  return (
    <dialog
      className="rs-settings dark"
      aria-label="Settings"
      ref={openDialog}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (query) search("");
        else leave(close);
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          leave(close);
      }}
      onKeyDown={(e) => {
        if (
          e.key === "/" &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          (e.target as HTMLElement).closest("dialog") === e.currentTarget &&
          !(e.target as HTMLElement).closest("input,textarea,[contenteditable]")
        ) {
          e.preventDefault();
          input.current?.focus();
        }
      }}
    >
      <aside>
        <label className="rs-search">
          <Search size={16} />
          <input
            aria-label="Search settings"
            aria-keyshortcuts="/"
            ref={input}
            placeholder="Search"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && q && items[0]) select(items[0][0]);
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const buttons = nav.current?.querySelectorAll("button");
                if (buttons) buttons[e.key === "ArrowDown" ? 0 : buttons.length - 1]?.focus();
              }
            }}
          />
          <kbd>/</kbd>
        </label>
        <nav
          aria-label="Settings categories"
          ref={nav}
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
            const index = buttons.findIndex((button) => button === e.target);
            if (index < 0) return;
            if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
              e.preventDefault();
              (buttons[index - 1] ?? input.current)?.focus();
            } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
              e.preventDefault();
              buttons[index + 1]?.focus();
            }
          }}
        >
          {items.map(([id, title, Icon]) => (
            <div key={id}>
              {!q && groups[id] && <h3>{groups[id]}</h3>}
              <button
                data-section={id}
                aria-current={section === id ? "page" : undefined}
                aria-description={id === "company" && dirty ? "Unsaved changes" : undefined}
                onClick={() => select(id)}
              >
                <Icon size={16} />
                {title}
                {id === "company" && dirty && <span className="rs-unsaved" />}
              </button>
            </div>
          ))}
          {!items.length && <p role="status">No matching settings</p>}
        </nav>
        <footer>
          <Building2 size={15} />
          <span>{p.books.company.name}</span>
        </footer>
      </aside>
      <div className="rs-right">
        <header>
          <span>Settings</span>
          <ChevronRight size={13} />
          <b aria-live="polite">{label}</b>
          {section === "general" && (
            <button className="rs-reset" onClick={() => update(defaults)}>
              <RotateCcw size={13} />
              Restore workspace defaults
            </button>
          )}
          <button aria-label="Close settings" onClick={() => leave(close)}>
            <X size={17} />
          </button>
        </header>
        <div ref={body} className="rs-scroll @container">
          <div className="rs-content">
            {section === "general" && (
              <>
                <h2>Workspace</h2>
                <div className="rs-group">
                  <Row title="Workspace tabs" hint="Keep recent pages open in tabs.">
                    <Toggle
                      label="Workspace tabs"
                      on={pref.tabs}
                      toggle={() => update({ ...pref, tabs: !pref.tabs })}
                    />
                  </Row>
                  <Row title="Compact sidebar" hint="Fit more pages in the sidebar.">
                    <Toggle
                      label="Compact sidebar"
                      on={pref.compact}
                      toggle={() => update({ ...pref, compact: !pref.compact })}
                    />
                  </Row>
                  <Row title="Open Chat on startup">
                    <Toggle
                      label="Open Chat on startup"
                      on={pref.chat}
                      toggle={() => update({ ...pref, chat: !pref.chat })}
                    />
                  </Row>
                </div>
                <h2>Sidebar</h2>
                <div className="rs-group">
                  <Row title="Navigation entries" hint="Find hidden pages with Ctrl K.">
                    <Button size="sm" variant="outline" onClick={() => showNavigation(true)}>
                      {entries.filter(([id]) => !pref.hidden.includes(id)).length} of{" "}
                      {entries.length} shown <ChevronRight size={14} />
                    </Button>
                  </Row>
                  {navigation && (
                    <Modal title="Navigation entries" close={() => showNavigation(false)} wide>
                      <div className="rs-group rs-entries">
                        {entries.map(([id, title]) => (
                          <Row title={title} key={id}>
                            <Toggle
                              label={title}
                              on={!pref.hidden.includes(id)}
                              toggle={() =>
                                update({
                                  ...pref,
                                  hidden: pref.hidden.includes(id)
                                    ? pref.hidden.filter((x) => x !== id)
                                    : [...pref.hidden, id],
                                })
                              }
                            />
                          </Row>
                        ))}
                      </div>
                    </Modal>
                  )}
                </div>
                <h2>Assistant</h2>
                <div className="rs-group">
                  <Row title="AI providers" hint="Choose Chat models and accounts.">
                    <Button variant="outline" size="sm" onClick={() => select("providers")}>
                      Manage models
                    </Button>
                  </Row>
                  <Row title="MCP connections" hint="Give an external assistant read-only access.">
                    <Button variant="outline" size="sm" onClick={() => select("connections")}>
                      Connections
                    </Button>
                  </Row>
                </div>
              </>
            )}
            {section === "shortcuts" && (
              <>
                <h2>Workspace shortcuts</h2>
                <div className="rs-group">
                  {shortcuts.map(([title, shortcut]) => (
                    <Row key={title} title={title}>
                      <span>
                        {shortcut.split(" ").map((k) => (
                          <kbd key={k}>{k}</kbd>
                        ))}
                      </span>
                    </Row>
                  ))}
                </div>
              </>
            )}
            <div
              hidden={section !== "company"}
              onChangeCapture={() => {
                setDirty(true);
                setSaved(false);
              }}
            >
              <h2>Business details</h2>
              <div className={panel + " p-5"}>
                <CompanyForm
                  company={p.books.company}
                  busy={p.busy}
                  save={p.save}
                  done={() => {
                    setSaved(true);
                    setDirty(false);
                  }}
                />
                {saved && (
                  <div role="status" className="flex gap-2 text-gain">
                    <Check size={16} />
                    Changes saved
                  </div>
                )}
              </div>
            </div>
            {section === "invoices" && (
              <>
                <h2>Invoice design</h2>
                <div className="rs-group">
                  <Row title="Invoice style" hint="Edit the layout, logo and UPI details.">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => leave(() => p.go({ page: "template" }))}
                    >
                      Edit style
                    </Button>
                  </Row>
                </div>
              </>
            )}
            {section === "import" && (
              <>
                <div className="rs-import">
                  <h2>Import data</h2>
                  <MigrationHelp />
                </div>
                <div className="rs-group">
                  <Row title="Customers and suppliers" hint="Map CSV columns and review contacts.">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => leave(() => p.go({ page: "import" }))}
                    >
                      Import CSV
                    </Button>
                  </Row>
                  <Row
                    title="Opening balances"
                    hint="Review CSV balances and the Opening equity offset."
                  >
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => leave(() => p.go({ page: "openings" }))}
                    >
                      Import balances
                    </Button>
                  </Row>
                </div>
              </>
            )}
            {section === "providers" && <ProviderSetup />}
            {section === "gstProvider" && (
              <GstConnection company={p.books.company} unlock={() => select("protection")} />
            )}
            {(section === "protection" || section === "connections") && (
              <div className="rs-access grid gap-3">
                <AccessPanel
                  key={section}
                  companies={p.books.companies}
                  connections={section === "connections"}
                  id={p.books.company.id}
                />
                {section === "protection" && owner && <TeamAccounts books={p.books} />}
                {section === "protection" && (
                  <div className={panel + " p-5"}>
                    <h2 className="font-semibold">Local backups</h2>
                    <p className="my-3 text-[13px] leading-5 text-muted-foreground">
                      Raven backs up all companies daily while running and before upgrades that
                      change the database. Keep an encrypted copy on a separate drive.
                    </p>
                    <BackupStatus />
                    <ProtectedBackup />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {pending && (
        <Modal title="Discard company changes?" role="alertdialog" close={() => confirm(undefined)}>
          <p>Edits to your business details have not been saved.</p>
          <footer className="mt-5 flex justify-end gap-2">
            <Button
              data-initial-focus
              variant="outline"
              onClick={() => {
                confirm(undefined);
                select("company");
              }}
            >
              Keep editing
            </Button>
            <Button onClick={pending.run}>Discard changes</Button>
          </footer>
        </Modal>
      )}
    </dialog>
  );
}
