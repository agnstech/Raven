import {
  StrictMode,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  type CSSProperties,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronsUpDown,
  FileText,
  LayoutDashboard,
  Palette,
  PanelLeft,
  Plus,
  ReceiptText,
  Search,
  Settings2,
  Sparkles,
  Users,
  X,
  CircleHelp,
  Laptop,
  ChevronRight,
  Building2,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useResizableWidth } from "~/hooks/useResizableWidth";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Accounts } from "./Accounts";
import { Assistant } from "./Assistant";
import { Billing } from "./Billing";
import { Brand, Initial, Modal, ErrorNote } from "./Common";
import {
  CompanyForm,
  ContactDialog,
  PaymentDialog,
  Settings,
  Welcome,
  type ContactAction,
} from "./Forms";
import { Overview, DocumentList, invoiceMatches } from "./Overview";
import {
  money,
  type Books,
  type Company,
  type Invoice,
  type Route,
  type ScreenProps,
} from "./books";
import "./theme.css";

const navigation = [
  ["home", "Overview", LayoutDashboard],
  ["sales", "Sales invoices", FileText],
  ["purchases", "Purchase bills", ReceiptText],
  ["contacts", "Contacts", Users],
  ["payments", "Payments", ArrowLeftRight],
  ["ledger", "General ledger", BookOpen],
  ["template", "Invoice design", Palette],
  ["settings", "Settings", Settings2],
] as const;
const home: Route = { page: "home" };
type Dialog =
  | "company"
  | "newCompany"
  | "search"
  | "help"
  | "create"
  | { payment: Invoice }
  | { contact: ContactAction };
type OpenBooks = Books & { company: Company };
function commandLink(label: string, route: Route) {
  return { label, route };
}
function Find({
  books,
  go,
  close,
}: {
  books: OpenBooks;
  go: (r: Route) => void;
  close: () => void;
}) {
  const [query, set] = useState("");
  const q = query.trim().toLowerCase();
  const options = [
    commandLink("New sales invoice", { page: "compose", kind: "sale" }),
    commandLink("New purchase bill", { page: "compose", kind: "purchase" }),
    ...navigation.map(([page, label]) => commandLink(label, { page })),
  ];
  const matches = q
    ? [
        ...options.filter((x) => x.label.toLowerCase().includes(q)),
        ...books.parties
          .filter((x) => [x.name, x.email, x.taxId, x.phone].join(" ").toLowerCase().includes(q))
          .slice(0, 15)
          .map((x) => commandLink(x.name + " · " + x.role, { page: "party", id: x.id })),
        ...books.invoices
          .filter((d) => invoiceMatches(d, q))
          .reverse()
          .slice(0, 25)
          .map((d) =>
            commandLink((d.number || "Draft") + " · " + d.party.name + " · " + money(d.total), {
              page: "invoice",
              id: d.id,
            }),
          ),
      ]
    : options;
  return (
    <Modal title={"Search " + books.company.name} close={close} wide>
      <Input
        nativeInput
        type="search"
        aria-label="Search company"
        size="lg"
        placeholder="Contact, invoice, item or action…"
        value={query}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && matches[0]) {
            e.preventDefault();
            go(matches[0].route);
          }
        }}
      />
      <div className="mt-3 max-h-[370px] overflow-y-auto">
        {matches.map((x) => (
          <button
            className="flex w-full items-center justify-between gap-2 rounded-lg p-3 text-left first:bg-quiet hover:text-primary"
            key={JSON.stringify(x.route)}
            onClick={() => go(x.route)}
          >
            <span className="break-all">{x.label}</span>
            <ArrowUpRight size={14} />
          </button>
        ))}
        {!matches.length && (
          <p className="p-6 text-center text-muted-foreground">No matches in this company.</p>
        )}
      </div>
    </Modal>
  );
}

function Shell({
  books,
  busy,
  save,
  switchTo,
}: {
  books: OpenBooks;
  busy: boolean;
  save: ScreenProps["save"];
  switchTo: (id: string) => void;
}) {
  const [route, navigate] = useState<Route>(home);
  const [modal, setModal] = useState<Dialog>();
  const [drawer, showDrawer] = useState(false);
  const [side, showSide] = useState(() => localStorage.getItem("aara.sidebar") !== "hidden");
  const [ask, showAsk] = useState(false);
  const mobile = useMediaQuery({ max: 1024 });
  const overlay = useMediaQuery({ max: 1170 });
  const content = useRef<HTMLElement>(null);
  const chat = useResizableWidth({
    storageKey: "aara.assistant",
    defaultWidth: 355,
    minWidth: 318,
    maxWidth: 475,
    edge: "left",
  });
  const active =
    route.page === "party"
      ? "contacts"
      : route.page === "compose"
        ? route.kind === "sale"
          ? "sales"
          : "purchases"
        : route.page === "invoice"
          ? books.invoices.find((d) => d.id === route.id)?.kind === "purchase"
            ? "purchases"
            : "sales"
          : route.page;
  const label = navigation.find(([k]) => k === active)?.[1];
  const company = books.company;
  function close() {
    if (!busy) setModal(undefined);
  }
  function go(next: Route) {
    navigate(next);
    showDrawer(false);
    setModal(undefined);
    if (overlay) showAsk(false);
  }
  function toggle() {
    if (mobile) {
      showDrawer(!drawer);
      showAsk(false);
    } else {
      localStorage.setItem("aara.sidebar", side ? "hidden" : "open");
      showSide(!side);
    }
  }
  const p: ScreenProps = {
    books,
    busy,
    route,
    go,
    save,
    editParty: (party, onSaved, role) =>
      setModal({
        contact: {
          ...(party ? { party } : {}),
          ...(role ? { role } : {}),
          ...(onSaved ? { onSaved } : {}),
        },
      }),
    pay: (payment) => setModal({ payment }),
  };
  const shortcut = useStableCallback((e: KeyboardEvent) => {
    if (modal || busy || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") {
      showDrawer(false);
      showAsk(false);
    }
    if (e.altKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      go({ page: "compose", kind: "sale" });
      return;
    }
    if (!e.ctrlKey && !e.metaKey) return;
    const k = e.key.toLowerCase();
    if (k === "k") {
      e.preventDefault();
      setModal("search");
    }
    if (k === "b") {
      e.preventDefault();
      toggle();
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [shortcut]);
  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0);
    document.title = company.name + " · " + (label ?? route.page) + " · Aara";
  }, [route, company.name, label]);
  const sidebar = (
    <aside
      aria-label="Navigation"
      className="flex h-full w-[223px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-[#f7f8fb] px-3 py-4"
    >
      <div className="mb-1 flex items-center justify-between px-2">
        <Brand />
        <Button size="icon-sm" variant="ghost-muted" aria-label="Collapse sidebar" onClick={toggle}>
          {mobile ? <X /> : <PanelLeft />}
        </Button>
      </div>
      <button
        onClick={() => setModal("company")}
        className="flex items-center gap-2.5 rounded-[11px] border border-[#e1e3ec] bg-white p-2 text-left shadow-xs/5 hover:border-[#b9b4e9]"
      >
        <Initial name={company.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{company.name}</span>
          <span className="block text-[11px] text-muted-foreground">Switch company</span>
        </span>
        <ChevronsUpDown size={14} className="text-muted-foreground" />
      </button>
      <nav className="space-y-1">
        {navigation.map(([page, title, Icon]) => (
          <div key={page}>
            {(page === "home" || page === "template") && (
              <div
                className={
                  "mb-2 px-3 text-xs font-medium text-[#747b8d] " +
                  (page === "home" ? "mt-2" : "mt-7")
                }
              >
                {page === "home" ? "Workspace" : "Preferences"}
              </div>
            )}
            <button
              className="flex h-10 w-full items-center gap-3 rounded-[9px] px-3 text-left text-[13px] font-medium text-[#545c6e] hover:bg-[#eeeff6] aria-[current=page]:bg-[#e9e7fc] aria-[current=page]:text-[#4839c9]"
              onClick={() => go({ page })}
              aria-current={active === page ? "page" : undefined}
            >
              <Icon size={17} />
              {title}
            </button>
          </div>
        ))}
      </nav>
      <div className="mt-auto space-y-2">
        <button
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-muted-foreground hover:bg-accent"
          onClick={() => setModal("help")}
        >
          <CircleHelp size={17} />
          Help & shortcuts
        </button>
        <button
          onClick={() => go({ page: "settings" })}
          className="flex w-full items-center gap-3 border-t border-border px-3 pt-4 text-[13px] text-muted-foreground"
        >
          <Laptop size={16} />
          On this PC
          <span className="ml-auto size-2 rounded-full bg-emerald-500" />
        </button>
      </div>
    </aside>
  );
  return (
    <div inert={busy} aria-busy={busy} className="flex h-dvh min-w-0 overflow-hidden bg-white">
      {!mobile && side && sidebar}
      {mobile && drawer && (
        <div
          className="fixed inset-0 z-40 bg-[#16172c44]"
          onClick={(e) => {
            if (e.target === e.currentTarget) showDrawer(false);
          }}
        >
          {sidebar}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col" inert={(mobile && drawer) || (overlay && ask)}>
        <header className="flex min-h-15 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-6">
          {(mobile || !side) && (
            <Button aria-label="Open navigation" variant="ghost-muted" size="icon" onClick={toggle}>
              <PanelLeft />
            </Button>
          )}
          <button
            className="truncate text-[13px] font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setModal("company")}
          >
            {company.name}
          </button>
          <ChevronRight size={13} className="hidden text-muted-foreground sm:block" />
          <span className="hidden shrink-0 text-[13px] font-medium sm:block">{label}</span>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-3">
            <button
              onClick={() => setModal("search")}
              aria-label="Search"
              className="flex h-8 items-center gap-2 rounded-lg px-1 text-xs text-muted-foreground hover:bg-quiet sm:border sm:border-border sm:px-2.5"
            >
              <Search size={16} />
              <span className="hidden lg:block">Search</span>
              <kbd className="ml-6 hidden rounded border border-border px-1 text-[10px] sm:block">
                Ctrl K
              </kbd>
            </button>
            <button
              onClick={() => showAsk(!ask)}
              aria-label="Ask Aara"
              aria-pressed={ask}
              className="flex h-8 items-center gap-2 rounded-lg bg-[#efedff] px-2 text-[13px] font-medium text-[#5046ce] hover:bg-[#e3dfff] aria-pressed:ring-1 aria-pressed:ring-primary sm:px-3"
            >
              <Sparkles size={15} />
              <span className="hidden min-[470px]:block">Ask Aara</span>
            </button>
            <Button aria-label="Quick create" onClick={() => setModal("create")} size="icon">
              <Plus />
            </Button>
          </div>
        </header>
        <main
          className="@container scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain"
          ref={content}
        >
          <div className="mx-auto w-full max-w-[1430px] px-4 py-6 pb-12 @2xl:px-7 @4xl:px-10 @4xl:pt-8">
            {route.page === "home" ? (
              <Overview {...p} />
            ) : route.page === "sales" || route.page === "purchases" ? (
              <DocumentList key={route.page + (route.filter ?? "")} {...p} />
            ) : route.page === "settings" ? (
              <Settings {...p} />
            ) : route.page === "template" ||
              route.page === "compose" ||
              route.page === "invoice" ? (
              <Billing {...p} />
            ) : (
              <Accounts {...p} />
            )}
          </div>
        </main>
      </div>
      {ask && overlay && (
        <button
          aria-label="Dismiss assistant"
          className="fixed inset-0 z-30 bg-[#16172c44]"
          onClick={() => showAsk(false)}
        />
      )}
      <aside
        aria-label="Assistant"
        className={
          "shrink-0 border-l border-border bg-white " +
          (!ask ? "hidden " : "") +
          (overlay
            ? "fixed inset-y-0 right-0 z-40 w-[min(400px,100%)]"
            : "relative w-(--resizable-width)")
        }
        style={{ "--resizable-width": chat.width + "px" } as CSSProperties}
      >
        <Assistant p={p} close={() => showAsk(false)} follow={go} />
        {!overlay && (
          <button
            {...chat.handlers}
            aria-label="Resize assistant"
            className="absolute inset-y-1 -left-1 w-2 cursor-col-resize touch-none hover:bg-primary/10"
            onDoubleClick={() => chat.setWidth(355)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight")
                chat.setWidth(chat.width + (e.key === "ArrowLeft" ? 15 : -15));
            }}
          />
        )}
      </aside>
      {modal === "search" && <Find books={books} go={go} close={close} />}
      {modal === "help" && (
        <Modal title="Getting around" close={close}>
          <div className="space-y-4 text-sm leading-6">
            <p>
              Add a customer or supplier in Contacts. Choose Both if you buy from them and sell to
              them.
            </p>
            <p>
              Save a draft to keep editing. Issuing a document posts it to the ledger. Record
              payments only after money changes hands.
            </p>
            <p>
              Ask Aara uses built-in queries. Use a separate MCP client for AI tools. Download your
              backup in Settings.
            </p>
            <p>
              <b>Ctrl K</b> searches the company. <b>Ctrl B</b> toggles navigation. <b>Alt N</b>{" "}
              starts a new invoice.
            </p>
          </div>
        </Modal>
      )}
      {modal === "company" && (
        <Modal title="Your companies" close={close}>
          <div className="mb-4 grid gap-1">
            {books.companies.map((c) => (
              <button
                className="flex items-center gap-3 rounded-xl p-2.5 text-left hover:bg-quiet"
                key={c.id}
                disabled={busy}
                onClick={() => {
                  close();
                  showDrawer(false);
                  if (c.id !== company.id) switchTo(c.id);
                }}
              >
                <Initial name={c.name} />
                <span className="min-w-0 flex-1 break-words font-medium">{c.name}</span>
                {c.id === company.id && <Check size={16} className="text-primary" />}
              </button>
            ))}
          </div>
          <Button onClick={() => setModal("newCompany")}>
            <Plus />
            Add company
          </Button>
        </Modal>
      )}
      {modal === "newCompany" && (
        <Modal title="Add company" close={close} wide>
          <CompanyForm save={save} busy={busy} done={close} />
        </Modal>
      )}
      {modal === "create" && (
        <Modal title="Create new" close={close}>
          {[
            {
              label: "Sales invoice",
              icon: FileText,
              action: () => go({ page: "compose", kind: "sale" }),
            },
            {
              label: "Purchase bill",
              icon: ReceiptText,
              action: () => go({ page: "compose", kind: "purchase" }),
            },
            { label: "Contact", icon: Users, action: () => p.editParty() },
            { label: "Company", icon: Building2, action: () => setModal("newCompany") },
          ].map(({ icon: Icon, label, action }) => (
            <button
              key={label}
              className="flex w-full items-center gap-3 rounded-lg p-3 text-left font-medium hover:bg-quiet"
              onClick={action}
            >
              <Icon size={17} className="text-primary" />
              {label}
              <ArrowUpRight className="ml-auto text-muted-foreground" size={15} />
            </button>
          ))}
        </Modal>
      )}
      {typeof modal === "object" &&
        ("contact" in modal ? (
          <ContactDialog
            action={modal.contact}
            close={() => setModal(undefined)}
            save={save}
            busy={busy}
          />
        ) : (
          <PaymentDialog
            invoice={modal.payment}
            close={() => setModal(undefined)}
            save={save}
            busy={busy}
          />
        ))}
    </div>
  );
}

async function request(path: string, body?: string): Promise<Books> {
  const res = await fetch(path, {
    headers: { "X-Aara": "1", "Content-Type": "application/json" },
    ...(body ? { method: "POST", body } : {}),
    signal: AbortSignal.timeout(25000),
  });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || "Unable to open your books.");
  const books: Books = value;
  for (const doc of books.invoices) {
    const t = doc.company.template;
    if (t.logo?.startsWith("logo-")) t.logo = books.logos?.[t.logo] ?? "";
  }
  return books;
}
function App() {
  const [data, setData] = useState<Books>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const retry = useRef({ key: "", id: "" });
  function accept(next: Books) {
    setData(next);
    if (next.company) localStorage.setItem("aara.company", next.company.id);
  }
  async function load(companyId: string | null) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    fail("");
    try {
      const next = await request(
        "/api/books" + (companyId ? "?companyId=" + encodeURIComponent(companyId) : ""),
      );
      accept(next);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Cannot load company.");
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const initialLoad = useStableCallback(() => load(localStorage.getItem("aara.company")));
  useEffect(() => {
    void initialLoad();
  }, [initialLoad]);
  const save: ScreenProps["save"] = async (command) => {
    if (active.current || !data) throw new Error("Another update is still saving.");
    active.current = true;
    setBusy(true);
    const create = command.type === "createCompany";
    const payload = {
      companyId: create ? null : data.company?.id,
      revision: create ? 0 : data.revision,
      command,
    };
    const key = JSON.stringify(payload);
    // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Browser idempotency keys are generated independently of the T3 runtime.
    if (retry.current.key !== key) retry.current = { key, id: crypto.randomUUID() };
    try {
      const next = await request(
        "/api/command",
        JSON.stringify({ ...payload, requestId: retry.current.id }),
      );
      retry.current = { key: "", id: "" };
      accept(next);
      return next;
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  if (error)
    return (
      <div className="mx-auto max-w-md space-y-4 p-8">
        <Brand />
        <ErrorNote text={error} />
        <Button onClick={() => void load(null)}>Open available books</Button>
      </div>
    );
  if (!data)
    return (
      <div className="grid min-h-dvh place-items-center">
        <Brand />
      </div>
    );
  if (!data.company) return <Welcome save={save} busy={busy} />;
  return (
    <Shell
      key={data.company.id}
      books={{ ...data, company: data.company }}
      busy={busy}
      save={save}
      switchTo={(id) => void load(id)}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
