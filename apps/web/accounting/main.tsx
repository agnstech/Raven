import { lazy, Suspense, StrictMode, useState, useRef, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeftRight,
  Boxes,
  History,
  Landmark,
  ScrollText,
  FileInput,
  Clock3,
  MessagesSquare,
  ArrowUpRight,
  BookOpen,
  ChartNoAxesCombined,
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
  Users,
  X,
  CircleHelp,
  ChevronRight,
  Building2,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Accounts } from "./Accounts";
import { useConversations } from "./conversations";

import { Billing } from "./Billing";
import { Brand, status, Initial, Modal, ErrorNote } from "./Common";
import {
  CompanyForm,
  ContactDialog,
  PaymentDialog,
  Settings,
  Welcome,
  type ContactAction,
} from "./Forms";
import { Overview } from "./Dashboard";
import { DocumentList, invoiceMatches } from "./Overview";
import {
  money,
  type Books,
  type Company,
  type Invoice,
  type Route,
  type ScreenProps,
} from "./books";
import "./theme.css";
import "./workspace.css";

const Assistant = lazy(() =>
  import("./Assistant").then((module) => ({ default: module.Assistant })),
);
const ChatSidebar = lazy(() => import("./ChatSidebar"));
const InventoryPage = lazy(() =>
  import("./InventoryPage").then((m) => ({ default: m.InventoryPage })),
);
const VouchersPage = lazy(() =>
  import("./VouchersPage").then((m) => ({ default: m.VouchersPage })),
);
const ReconciliationPage = lazy(() =>
  import("./ReconciliationPage").then((m) => ({ default: m.ReconciliationPage })),
);
const AgeingPage = lazy(() => import("./AgeingPage").then((m) => ({ default: m.AgeingPage })));
const AuditPage = lazy(() => import("./AuditPage").then((m) => ({ default: m.AuditPage })));
const ImportPage = lazy(() => import("./ImportPage").then((m) => ({ default: m.ImportPage })));
const navigation = [
  ["home", "Overview", LayoutDashboard],
  ["sales", "Sales invoices", FileText],
  ["purchases", "Purchase bills", ReceiptText],
  ["payments", "Payments", ArrowLeftRight],
  ["vouchers", "Vouchers", ScrollText],
  ["banking", "Bank reconciliation", Landmark],
  ["contacts", "Contacts", Users],
  ["inventory", "Inventory", Boxes],
  ["ledger", "General ledger", BookOpen],
  ["reports", "Financial reports", ChartNoAxesCombined],
  ["ageing", "Outstanding ageing", Clock3],
  ["audit", "Audit & locks", History],
  ["import", "Import contacts", FileInput],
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
    commandLink("New voucher or expense", { page: "vouchers", create: true }),
    commandLink("New stock item", { page: "inventory", create: true }),
    ...navigation.map(([page, label]) => commandLink(label, { page })),
  ];
  const matches = q
    ? [
        ...options.filter((x) => x.label.toLowerCase().includes(q)),
        ...books.parties
          .filter((x) => [x.name, x.email, x.taxId, x.phone].join(" ").toLowerCase().includes(q))
          .slice(0, 15)
          .map((x) => commandLink(x.name + " · " + x.role, { page: "party", id: x.id })),
        ...books.stockItems
          .filter((x) => [x.sku, x.name].join(" ").toLowerCase().includes(q))
          .slice(0, 12)
          .map((x) => commandLink(x.sku + " · " + x.name, { page: "inventory", id: x.id })),
        ...books.vouchers
          .filter((x) => [x.kind, x.memo, x.reference].join(" ").toLowerCase().includes(q))
          .reverse()
          .slice(0, 12)
          .map((x) => commandLink(x.memo + " · " + x.kind, { page: "vouchers", id: x.id })),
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
  const chats = useConversations(books.company.id);
  const [chat, showAsk] = useState<boolean>();
  const ask = chat === true;

  const mobile = useMediaQuery({ max: 900 });
  const threadSearch = useRef<HTMLInputElement | null>(null);
  const focusWhenOpen = useRef(false);
  const registerSearch = useStableCallback((node: HTMLInputElement | null) => {
    threadSearch.current = node;
    if (node && focusWhenOpen.current) {
      focusWhenOpen.current = false;
      node.focus();
    }
  });
  function searchThreads() {
    if (threadSearch.current) {
      threadSearch.current.focus();
      threadSearch.current.select();
    } else {
      focusWhenOpen.current = true;
      toggle();
    }
  }
  const content = useRef<HTMLElement>(null);
  const overdue = books.invoices.filter((d) => d.kind === "sale" && status(d) === "Overdue").length;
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
    if (ask) showAsk(false);
  }
  function toggle() {
    if (mobile) {
      showDrawer(!drawer);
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
    }
    if (e.altKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      go({ page: "compose", kind: "sale" });
      return;
    }
    if (!e.ctrlKey && !e.metaKey) return;
    const k = e.key.toLowerCase();
    if (k === "j") {
      e.preventDefault();
      showAsk(!ask);
      showDrawer(false);
      return;
    }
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
    document.title = company.name + " · " + (ask ? "Chat" : (label ?? route.page)) + " · Raven";
  }, [ask, route, company.name, label]);
  const sidebar = ask ? (
    <Suspense>
      <ChatSidebar
        chats={chats}
        company={company.name}
        backLabel={label ?? "books"}
        mobile={mobile}
        registerSearch={registerSearch}
        closeDrawer={() => showDrawer(false)}
        toggle={toggle}
        overview={() => go(home)}
        back={() => {
          showAsk(false);
          showDrawer(false);
        }}
        switchCompany={() => setModal("company")}
        settings={() => go({ page: "settings" })}
        help={() => setModal("help")}
      />
    </Suspense>
  ) : (
    <aside className="rail" aria-label="Navigation">
      <div className="rail-brand">
        <Brand />
        <button className="icon-btn" aria-label="Collapse sidebar" onClick={toggle}>
          {mobile ? <X size={16} /> : <PanelLeft size={16} />}
        </button>
      </div>
      <div className="rail-scroll">
        <h3>Workspace</h3>
        <button aria-current={active === "home" ? "page" : undefined} onClick={() => go(home)}>
          <LayoutDashboard />
          Overview
        </button>
        <button
          onClick={() => {
            showAsk(true);
            showDrawer(false);
          }}
        >
          <MessagesSquare />
          Chat<kbd>Ctrl J</kbd>
        </button>
        {navigation.slice(1).map(([page, title, Icon]) => (
          <div key={page}>
            {page === "sales" && <h3>Accounting</h3>}
            {page === "ledger" && <h3>Reports</h3>}
            {page === "contacts" && <h3>Business</h3>}
            {page === "import" && <h3>Preferences</h3>}
            <button
              aria-current={active === page ? "page" : undefined}
              onClick={() => go({ page })}
            >
              <Icon />
              {title}
              {page === "sales" && overdue > 0 && <b>{overdue}</b>}
            </button>
          </div>
        ))}
      </div>
      <button className="rail-help" onClick={() => setModal("help")}>
        <CircleHelp />
        Help & shortcuts
      </button>
      <button
        className="rail-company"
        aria-label={"Switch company, " + company.name}
        onClick={() => setModal("company")}
      >
        <Initial name={company.name} />
        <span>
          {company.name}
          <small>On this PC</small>
        </span>
        <ChevronsUpDown />
      </button>
    </aside>
  );
  return (
    <div
      className={ask ? "workspace rt-workspace dark" : "workspace"}
      inert={busy}
      aria-busy={busy}
    >
      {!mobile && side && sidebar}
      {mobile && drawer && (
        <div
          className="rail-shade"
          onClick={(e) => {
            if (e.target === e.currentTarget) showDrawer(false);
          }}
        >
          {sidebar}
        </div>
      )}
      <div className="desk" inert={mobile && drawer}>
        {!ask && (
          <header className="desk-top">
            {(mobile || !side) && (
              <button aria-label="Open navigation" onClick={toggle} className="icon-btn">
                <PanelLeft size={17} />
              </button>
            )}
            <div className="crumbs">
              <button onClick={() => setModal("company")}>
                <Building2 size={14} />
                <span>{company.name}</span>
              </button>
              <ChevronRight />
              <span className="crumb-section">
                {active === "home"
                  ? "Workspace"
                  : ["ledger", "reports", "ageing", "audit"].includes(active)
                    ? "Reports"
                    : ["settings", "template", "import"].includes(active)
                      ? "Preferences"
                      : ["contacts", "inventory"].includes(active)
                        ? "Business"
                        : "Accounting"}
              </span>
              <ChevronRight className="crumb-section" />
              <strong>{label}</strong>
            </div>
            <button className="desk-search" aria-label="Search" onClick={() => setModal("search")}>
              <Search size={14} />
              <span>Search</span>
              <kbd>Ctrl K</kbd>
            </button>
            <button
              aria-label="Quick create"
              className="icon-btn quick"
              onClick={() => setModal("create")}
            >
              <Plus size={16} />
            </button>
          </header>
        )}
        <main className="@container scrollbar-gutter-both book-pane" hidden={ask} ref={content}>
          <div className="book-inner">
            <Suspense fallback={<div className="p-6 text-muted-foreground">Opening…</div>}>
              {route.page === "inventory" ? (
                <InventoryPage key={route.create ? "create" : "browse"} {...p} />
              ) : route.page === "vouchers" ? (
                <VouchersPage key={route.create ? "create" : "browse"} {...p} />
              ) : route.page === "banking" ? (
                <ReconciliationPage {...p} />
              ) : route.page === "ageing" ? (
                <AgeingPage {...p} />
              ) : route.page === "audit" ? (
                <AuditPage {...p} />
              ) : route.page === "import" ? (
                <ImportPage {...p} />
              ) : route.page === "home" ? (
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
            </Suspense>
          </div>
        </main>
        <div className="chat-pane" hidden={!ask}>
          {chat !== undefined && (
            <Suspense fallback={<div className="p-6 text-muted-foreground">Opening chat…</div>}>
              <Assistant
                openSidebar={toggle}
                sidebarOpen={mobile ? drawer : side}
                history={searchThreads}
                company={() => setModal("company")}
                p={p}
                chats={chats}
                visible={ask}
                follow={go}
              />
            </Suspense>
          )}
        </div>
      </div>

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
              Ctrl J opens Chat. Select a provider, account and model in the composer. Preview what
              goes to a cloud provider before sending. Download your backup in Settings.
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
            {
              label: "Voucher or expense",
              icon: ScrollText,
              action: () => go({ page: "vouchers", create: true }),
            },
            {
              label: "Stock item",
              icon: Boxes,
              action: () => go({ page: "inventory", create: true }),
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
  if (!Array.isArray(books.vouchers) || !Array.isArray(books.audit))
    throw new Error(
      "An older Raven server is running. Close its console and reopen Start Raven to load the updated books.",
    );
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
    try {
      if (next.company) localStorage.setItem("aara.company", next.company.id);
    } catch {
      /* Saving a preference must not turn a successful posting into a failed request. */
    }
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
