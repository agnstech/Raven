import {
  Activity,
  Component,
  type ComponentProps,
  type ReactNode,
  lazy,
  Suspense,
  StrictMode,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useContext,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeftRight,
  Wallet,
  BookOpenCheck,
  ClipboardList,
  FileSpreadsheet,
  Boxes,
  History,
  CalendarCheck2,
  Landmark,
  ScrollText,
  FileInput,
  FileCheck2,
  FileMinus2,
  ListChecks,
  PanelRight,
  Clock3,
  MessagesSquare,
  ArrowUpRight,
  BookOpen,
  ChartNoAxesCombined,
  Check,
  ChevronsUpDown,
  FileText,
  LayoutDashboard,
  ListTodo,
  Palette,
  PanelLeft,
  Plus,
  ReceiptText,
  Files,
  Search,
  Settings2,
  Users,
  X,
  CircleHelp,
  ChevronRight,
  Building2,
} from "lucide-react";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "~/components/ui/menu";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { RecurringRunner } from "./RecurringRunner";
import { useStableCallback } from "~/hooks/useStableCallback";
import { AccessGate, TeamMember, SignOut } from "./AccessPanel";
import { canOpen, canSave, roleLabels } from "./members";
import { SettingsDialog, readPreferences, type DevicePreferences } from "./SettingsDialog";
import { GuideDialog } from "./GuideDialog";
import { Accounts } from "./Accounts";
import { useWorkspaceSync } from "./workspaceSync";
import { billingDrafts, draftConflicts, type DraftConflict } from "./draftStore";
import { DraftRecovery, DraftReview } from "./DraftReview";
import { WorkspaceTabs, initialWorkspaceRoute } from "./WorkspaceTabs";
import { stockMatches } from "./inventory.ts";
import { mergeVoucher } from "./voucherResult";
import { mergeChanges } from "./changes";
import { readBookPages } from "./bookPages";

import { Billing } from "./Billing";
import { Brand, status, Initial, Modal, ErrorNote } from "./Common";
import { CompanyForm, ContactDialog, PaymentDialog, Welcome, type ContactAction } from "./Forms";
import { Overview } from "./Dashboard";
import { DocumentList, invoiceMatches } from "./Overview";
import {
  money,
  sectionRoute,
  type Books,
  type PaymentSuggestion,
  type Company,
  type Invoice,
  type Route,
  type ScreenProps,
} from "./books";
import "./theme.css";
import "./workspace.css";
import "./desktop.css";

// An older open tab can request a lazy module that was replaced during an update.
// Leave the shell usable and never reload over unexported work automatically.
class BookPage extends Component<{ route: Route; children: ReactNode }> {
  override state = { route: this.props.route, failed: false };
  static getDerivedStateFromProps({ route }: { route: Route }, state: { route: Route }) {
    return route === state.route ? null : { route, failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section
        role="alert"
        className="mx-auto flex max-w-md flex-col items-start gap-3 py-12 text-sm"
      >
        <h2 className="text-lg font-semibold">This page couldn’t open</h2>
        <p className="text-muted-foreground">
          You can open another page from the sidebar. If Raven was updated, save or export any work
          in this tab before reloading.
        </p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Reload Raven
        </Button>
      </section>
    );
  }
}

function loadChat() {
  return lazy(() => import("./Assistant").then((module) => ({ default: module.Assistant })));
}

// A failed import is cached by React.lazy. Retry with a fresh loader without
// reloading the books or losing an in-progress invoice.
class ChatPanel extends Component<ComponentProps<typeof import("./Assistant").Assistant>> {
  override state = { failed: false, panel: loadChat() };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (this.state.failed)
      return (
        <div className="flex h-full flex-col justify-center gap-3 p-6 text-sm" role="alert">
          <MessagesSquare className="size-5 text-muted-foreground" />
          <h2 className="text-base font-semibold">Chat couldn’t open</h2>
          <p className="text-muted-foreground">
            You can keep working in your books. If retrying fails, save your work and reload Raven
            to pick up the latest version.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => this.setState({ failed: false, panel: loadChat() })}>
              Retry chat
            </Button>
            <Button variant="outline" onClick={this.props.close}>
              Close chat
            </Button>
          </div>
        </div>
      );
    const Assistant = this.state.panel;
    return (
      <Suspense
        fallback={
          <div role="status" className="p-6 text-muted-foreground">
            Opening chat…
          </div>
        }
      >
        <Assistant {...this.props} />
      </Suspense>
    );
  }
}
const GstPage = lazy(() => import("./GstPage").then((m) => ({ default: m.GstPage })));
const PurchaseCapture = lazy(() =>
  import("./PurchaseCapture.tsx").then((m) => ({ default: m.PurchaseCapture })),
);
const DayBook = lazy(() => import("./DayBook.tsx").then((m) => ({ default: m.DayBook })));
const GstrMatch = lazy(() => import("./GstrMatch.tsx").then((m) => ({ default: m.GstrMatch })));
const PortalRegister = lazy(() =>
  import("./PortalRegister").then((m) => ({ default: m.PortalRegister })),
);
const AdvancesPage = lazy(() =>
  import("./AdvancesPage").then((m) => ({ default: m.AdvancesPage })),
);
const PaymentAllocation = lazy(() =>
  import("./PaymentAllocation").then((m) => ({ default: m.PaymentAllocation })),
);
const PurchaseOrdersPage = lazy(() =>
  import("./PurchaseOrdersPage").then((m) => ({ default: m.PurchaseOrdersPage })),
);
const NotesPage = lazy(() => import("./NotesPage").then((m) => ({ default: m.NotesPage })));
const QuotationsPage = lazy(() =>
  import("./QuotationsPage").then((m) => ({ default: m.QuotationsPage })),
);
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
const YearEndPage = lazy(() => import("./YearEndPage"));
const ControlCentre = lazy(() => import("./ControlCentre"));
const OpeningImportPage = lazy(() =>
  import("./OpeningImportPage").then((m) => ({ default: m.OpeningImportPage })),
);
const AuditPage = lazy(() => import("./AuditPage").then((m) => ({ default: m.AuditPage })));
const ImportPage = lazy(() => import("./ImportPage").then((m) => ({ default: m.ImportPage })));
const navigation = [
  ["home", "Overview", LayoutDashboard],
  ["control", "Control centre", ListTodo],
  ["daybook", "Day book", BookOpenCheck],
  ["quotations", "Quotations", FileCheck2],
  ["sales", "Sales invoices", FileText],
  ["orders", "Purchase orders", ClipboardList],
  ["purchases", "Purchase bills", ReceiptText],
  ["notes", "Credit & debit notes", FileMinus2],
  ["payments", "Payments", ArrowLeftRight],
  ["advances", "Advances & refunds", Wallet],
  ["vouchers", "Vouchers", ScrollText],
  ["banking", "Bank reconciliation", Landmark],
  ["contacts", "Contacts", Users],
  ["inventory", "Inventory", Boxes],
  ["ledger", "General ledger", BookOpen],
  ["reports", "Financial reports", ChartNoAxesCombined],
  ["gst", "GST review", ListChecks],
  ["gstrmatch", "GSTR-2B matching", FileSpreadsheet],
  ["portal", "E-invoice & e-way bills", Files],
  ["ageing", "Outstanding balances", Clock3],
  ["yearEnd", "Year-end close", CalendarCheck2],
  ["audit", "Audit & locks", History],
  ["openings", "Import opening balances", FileInput],
  ["import", "Import contacts", FileInput],
  ["template", "Invoice style", Palette],
  ["settings", "Settings", Settings2],
] as const;
const sectionStarts = new Map<string, string>([
  ["quotations", "Sales & purchases"],
  ["payments", "Money"],
  ["contacts", "Business"],
  ["ledger", "Reports"],
  ["gst", "GST & transport"],
  ["ageing", "Review & close"],
]);
const entries = navigation.slice(0, -4);
const sidebarLinks = entries.map(([page, title, Icon], i) => ({
  page,
  title,
  Icon,
  group: entries
    .slice(0, i + 1)
    .reduce((previous, [id]) => sectionStarts.get(id) ?? previous, "Workspace"),
}));
function revealNavigationItem(button: HTMLButtonElement | null) {
  if (!button) return;
  const group = button.closest("details");
  if (group) group.open = true;
  button.scrollIntoView({ block: "nearest" });
}
const home: Route = { page: "home" };
type Dialog =
  | "company"
  | "newCompany"
  | "search"
  | "help"
  | { payment: Invoice; suggestion?: PaymentSuggestion }
  | { contact: ContactAction };
type OpenBooks = Books & { company: Company };
function commandLink(label: string, route: Route, key?: string) {
  return { label, route, key };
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
  const member = useContext(TeamMember);
  const [selected, select] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    results.current?.children[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const q = query.trim().toLowerCase();
  const options = [
    commandLink("Month-end close checklist", { page: "control", month: "previous" }),
    commandLink("New quotation", { page: "quotations", create: true }),
    commandLink("New sales invoice", { page: "compose", kind: "sale" }),
    commandLink("New purchase order", { page: "orders", create: true }),
    commandLink("Record an advance", { page: "advances", create: true }),
    commandLink("Receive or pay across invoices", { page: "allocate" }),
    commandLink("New purchase bill", { page: "compose", kind: "purchase" }),
    commandLink("Capture bill from file (PDF, image, Excel or CSV)", { page: "capture" }),
    commandLink("New voucher or expense", { page: "vouchers", create: true }),
    commandLink("Chart of accounts", { page: "ledger", chart: true }),
    commandLink("New stock item", { page: "inventory", create: true }),
    commandLink("AI providers and models", { page: "settings", section: "providers" }),
    commandLink("Outstanding ageing · amounts to collect and pay", { page: "ageing" }),
    commandLink("Import from TallyPrime or BUSY", { page: "settings", section: "import" }),
    commandLink("Bank statement · PDF or CSV", { page: "banking" }),
    commandLink("Company details and GSTIN", { page: "settings", section: "company" }),
    commandLink("GST provider · GSTINAPI.in, lookup and e-way bills", {
      page: "settings",
      section: "gstProvider",
    }),
    commandLink("Connections · MCP", { page: "settings", section: "connections" }),
    commandLink("Access and backups", { page: "settings", section: "protection" }),
    ...navigation.map(([page, label]) => commandLink(label, sectionRoute(page))),
  ].filter((option) => !member || canOpen(member, option.route));
  const names = new Map(books.parties.map((p) => [p.id, p.name]));
  const matches = q
    ? [
        ...options.filter((x) => x.label.toLowerCase().includes(q)),
        ...(books.customAccounts ?? [])
          .filter((x) => x.name.toLowerCase().includes(q))
          .slice(0, 12)
          .map((x) => commandLink(x.name + " · Ledger", { page: "ledger", account: x.name })),
        ...books.parties
          .filter((x) => [x.name, x.email, x.taxId, x.phone].join(" ").toLowerCase().includes(q))
          .slice(0, 15)
          .map((x) => commandLink(x.name + " · " + x.role, { page: "party", id: x.id })),
        ...books.stockItems
          .filter((x) => stockMatches(x, q))
          .slice(0, 12)
          .map((x) => commandLink(x.sku + " · " + x.name, { page: "inventory", id: x.id })),
        ...books.vouchers
          .filter((x) => [x.kind, x.memo, x.reference].join(" ").toLowerCase().includes(q))
          .reverse()
          .slice(0, 12)
          .map((x) => commandLink(x.memo + " · " + x.kind, { page: "vouchers", id: x.id })),
        ...books.notes
          .filter((n) => [n.number, n.reason].join(" ").toLowerCase().includes(q))
          .reverse()
          .slice(0, 12)
          .map((n) => commandLink(n.number + " · " + money(n.total), { page: "notes", id: n.id })),
        ...books.quotations
          .filter((d) => [d.number, d.party.name, d.reference].join(" ").toLowerCase().includes(q))
          .reverse()
          .slice(0, 15)
          .map((d) =>
            commandLink(d.number + " · " + d.party.name + " · " + money(d.total), {
              page: "quotations",
              id: d.id,
            }),
          ),
        ...books.orders
          .filter((d) => [d.number, d.party.name, d.reference].join(" ").toLowerCase().includes(q))
          .reverse()
          .slice(0, 15)
          .map((d) =>
            commandLink(d.number + " · " + d.party.name + " · " + money(d.total), {
              page: "orders",
              id: d.id,
            }),
          ),
        ...(books.portalRecords ?? [])
          .filter((r) => [r.number, r.ack, r.vehicle].join(" ").toLowerCase().includes(q))
          .reverse()
          .slice(0, 10)
          .map((r) =>
            commandLink(
              (r.kind === "irn" ? "IRN " : "E-way bill ") +
                r.number +
                (r.inactive ? " (inactive)" : ""),
              { page: "portal", invoiceId: r.invoiceId },
              r.id,
            ),
          ),
        ...(books.advances ?? [])
          .filter((a) =>
            [a.reference, names.get(a.partyId), ...a.events.map((e) => e.reference)]
              .join(" ")
              .toLowerCase()
              .includes(q),
          )
          .reverse()
          .slice(0, 12)
          .map((a) =>
            commandLink(
              [
                a.reversed ? "Reversed advance" : "Advance",
                names.get(a.partyId),
                a.reference,
                money(a.amount),
              ]
                .filter(Boolean)
                .join(" · "),
              { page: "advances", id: a.id },
            ),
          ),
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
        role="combobox"
        aria-expanded
        aria-controls="raven-search-results"
        aria-activedescendant={matches[selected] ? "raven-match-" + selected : undefined}
        onChange={(e) => {
          set(e.target.value);
          select(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            select((selected + matches.length + (e.key === "ArrowDown" ? 1 : -1)) % matches.length);
          }
          if (e.key === "Enter" && matches[selected]) {
            e.preventDefault();
            go(matches[selected].route);
          }
        }}
      />
      <div
        className="mt-3 max-h-[370px] overflow-y-auto"
        ref={results}
        id="raven-search-results"
        role="listbox"
        aria-label="Search results"
      >
        {matches.map((x, i) => (
          <button
            id={"raven-match-" + i}
            role="option"
            aria-selected={selected === i}
            tabIndex={-1}
            onPointerMove={() => select(i)}
            className="flex w-full items-center justify-between gap-2 rounded-lg p-3 text-left aria-selected:bg-secondary hover:text-primary"
            key={x.key ?? JSON.stringify(x.route)}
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

function preference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function Shell({
  books,
  busy,
  save,
  switchTo,
  refreshed,
  loadError,
  dismiss,
}: {
  books: OpenBooks;
  busy: boolean;
  save: ScreenProps["save"];
  switchTo: (id: string) => void;
  refreshed: number;
  loadError: string;
  dismiss: () => void;
}) {
  const [settings, setSettings] = useState<Extract<Route, { page: "settings" }>>();
  const [prefs, setPrefs] = useState(readPreferences);
  function updatePreferences(next: DevicePreferences) {
    setPrefs(next);
    try {
      localStorage.setItem("raven.desktop", JSON.stringify(next));
    } catch {
      /* Tab only. */
    }
  }
  const [styleRevision, setStyleRevision] = useState(0);
  const member = useContext(TeamMember);
  const [route, navigate] = useState<Route>(() =>
    prefs.tabs ? initialWorkspaceRoute(books.company.id, member, navigation) : home,
  );
  const [origin, setOrigin] = useState<{
    route: Route;
    label: string;
    top: number;
    focus: HTMLElement | null;
  }>();
  const restore = useRef<typeof origin>(undefined);
  // Keep the list mounted while a contact or a saved reference opens its own invoice.
  const [listOrigin, setListOrigin] = useState<typeof origin>();
  const register = listOrigin?.route ?? origin?.route ?? route;
  const { stale, backupFailed } = useWorkspaceSync(books.company.id, books.revision);
  const [modal, setModal] = useState<Dialog>();
  const [drawer, showDrawer] = useState(false);
  const [side, showSide] = useState(() => preference("aara.sidebar") !== "hidden");
  const restricted = !!member && member.role !== "accountant";
  const [denied, deny] = useState("");
  const [chat, showAsk] = useState<boolean | undefined>(() => prefs.chat || undefined);
  const overlay = useMediaQuery({ max: 1020 });
  const ask = !member && chat === true;
  const [picking, setPicking] = useState(false);

  const narrow = useMediaQuery({ max: 900 });
  const compact = useMediaQuery({ max: 1290 });
  const mobile = narrow || (ask && compact);
  const [chatWidth, setChatWidth] = useState(() => {
    try {
      return Math.min(720, Math.max(370, Number(localStorage.getItem("raven.chatWidth")) || 424));
    } catch {
      return 424;
    }
  });
  function resize(width: number) {
    const value = Math.round(
      Math.max(370, Math.min(width, 720, window.innerWidth - (mobile || !side ? 650 : 895))),
    );
    setChatWidth(value);
    try {
      localStorage.setItem("raven.chatWidth", String(value));
    } catch {
      /* Tab only. */
    }
  }
  function toggleChat() {
    if (member) return;
    showAsk(!ask);
    showDrawer(false);
  }
  const content = useRef<HTMLElement>(null);
  const overdue = books.invoices.filter((d) => d.kind === "sale" && status(d) === "Overdue").length;
  const active =
    route.page === "capture"
      ? "purchases"
      : route.page === "allocate"
        ? "payments"
        : route.page === "party"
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
  function canLeaveReview() {
    return (
      route.page !== "capture" ||
      !document.querySelector(".capture-review") ||
      (!busy && window.confirm("Discard this bill review and its file?"))
    );
  }
  const go = useStableCallback((next: Route, finishedCapture = false) => {
    if (member && !canOpen(member, next)) {
      deny(
        "This action isn’t available to your " +
          roleLabels[member.role].toLowerCase() +
          " account.",
      );
      return;
    }
    if (
      next.page !== "capture" &&
      next.page !== "settings" &&
      !finishedCapture &&
      !canLeaveReview()
    )
      return;
    if (next.page === "settings") setSettings(next);
    else {
      const enteringShipment = next.page === "portal" && next.generateFrom === "invoice";
      const leavingShipment = route.page === "portal" && route.generateFrom === "invoice";
      const focus = document.activeElement;
      const position = {
        route,
        label: route.page === "party" ? "Contact" : (label ?? ""),
        top: content.current?.scrollTop ?? 0,
        focus: focus instanceof HTMLElement && content.current?.contains(focus) ? focus : null,
      };
      const openingDetail =
        (route.page === "contacts" && next.page === "party") ||
        (route.page === "portal" && !route.invoiceId && next.page === "portal" && next.invoiceId);
      if (next.page === "invoice" || next.page === "compose" || enteringShipment) {
        if (route.page !== "invoice" && route.page !== "compose" && !leavingShipment) {
          const source = [
            "home",
            "control",
            "sales",
            "purchases",
            "daybook",
            "ageing",
            "party",
            "payments",
            "ledger",
            "reports",
            "gst",
            "gstrmatch",
            "portal",
            "audit",
            "inventory",
          ].includes(route.page);
          setOrigin(source && label ? position : undefined);
        }
      } else {
        restore.current = next === origin?.route ? origin : undefined;
        setOrigin(undefined);
        if (openingDetail) setListOrigin(position);
        else if (listOrigin) {
          const returning =
            (next.page === "contacts" && listOrigin.route.page === "contacts") ||
            (next.page === "portal" && !next.invoiceId && listOrigin.route.page === "portal");
          if (returning) restore.current = listOrigin;
          if (
            !(listOrigin.route.page === "contacts" && next.page === "party") &&
            !(listOrigin.route.page === "portal" && next.page === "portal" && next.invoiceId)
          )
            setListOrigin(undefined);
        }
      }
      setSettings(undefined);
      navigate(next);
    }
    showDrawer(false);
    setModal(undefined);
  });
  function toggle() {
    if (mobile) {
      showDrawer(!drawer);
    } else {
      try {
        localStorage.setItem("aara.sidebar", side ? "hidden" : "open");
      } catch {
        /* Retain the choice for this tab. */
      }
      showSide(!side);
    }
  }
  const p: ScreenProps = {
    ...(member ? { member } : {}),
    books,
    busy,
    route,
    go,
    save,
    editParty: (party, onSaved, role) =>
      restricted
        ? deny("Ask an accountant to update contacts.")
        : setModal({
            contact: {
              ...(party ? { party } : {}),
              ...(role ? { role } : {}),
              ...(onSaved ? { onSaved } : {}),
            },
          }),
    pay: (payment, suggestion) =>
      restricted
        ? deny("Ask an accountant to record payments.")
        : setModal({ payment, ...(suggestion ? { suggestion } : {}) }),
  };
  const shortcut = useStableCallback((e: KeyboardEvent) => {
    if (e.isComposing || e.repeat || e.defaultPrevented) return;
    if (
      modal === "search" &&
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === "k"
    ) {
      e.preventDefault();
      close();
      return;
    }
    if (modal || settings || busy || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") {
      showDrawer(false);
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (
        e.target instanceof Element &&
        e.target.closest("#raven-chat,input,textarea,select,[contenteditable=true]")
      )
        return;
      if (e.key === "ArrowLeft" && origin) {
        e.preventDefault();
        go(origin.route);
        return;
      }
      const destinations: Record<string, Route> = {
        n: { page: "compose", kind: "sale" },
        p: { page: "compose", kind: "purchase" },
        v: { page: "vouchers", create: true },
        r: { page: "allocate" },
      };
      const destination = destinations[e.key.toLowerCase()];
      if (destination) {
        e.preventDefault();
        go(destination);
        return;
      }
    }
    if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey) return;
    const k = e.key.toLowerCase();
    if (k === ",") {
      e.preventDefault();
      go({ page: "settings" });
      return;
    }
    if (k === "j") {
      e.preventDefault();
      toggleChat();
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
    const previous = restore.current;
    restore.current = undefined;
    content.current?.scrollTo(0, previous?.top ?? 0);
    if (previous?.focus?.isConnected) previous.focus.focus({ preventScroll: true });
    document.title = company.name + " · " + (label ?? route.page) + " · Raven";
  }, [route, company.name, label]);
  const links = sidebarLinks.filter(
    ({ page }) =>
      page === "home" ||
      (member ? canOpen(member, sectionRoute(page)) : !prefs.hidden.includes(page)),
  );
  const groups = new Map<string, typeof links>();
  for (const link of links) {
    const group = groups.get(link.group);
    if (group) group.push(link);
    else groups.set(link.group, [link]);
  }
  const sidebar = (
    <aside className="rail" aria-label="Navigation">
      <div className="rail-brand">
        <Brand />
        <button className="icon-btn" aria-label="Collapse sidebar" onClick={toggle}>
          {mobile ? <X size={16} /> : <PanelLeft size={16} />}
        </button>
      </div>
      <div className="rail-scroll">
        {Array.from(groups, ([group, items]) => (
          <details key={group} open className="rail-section">
            <summary>
              {group}
              <ChevronRight size={12} />
            </summary>
            {items.map(({ page, title, Icon }) => (
              <button
                key={page}
                ref={active === page ? revealNavigationItem : undefined}
                aria-current={active === page ? "page" : undefined}
                onClick={() => go(sectionRoute(page))}
              >
                <Icon />
                <span>{title}</span>
                {page === "sales" && overdue > 0 && (
                  <b aria-label={overdue + " overdue"}>{overdue}</b>
                )}
              </button>
            ))}
          </details>
        ))}
      </div>
      {!member && (
        <button
          className="rail-prefs"
          aria-current={
            settings || ["settings", "import", "template", "openings"].includes(active)
              ? "page"
              : undefined
          }
          onClick={() => go({ page: "settings" })}
        >
          <Settings2 />
          Settings
        </button>
      )}
      <button className="rail-help" onClick={() => setModal("help")}>
        <CircleHelp />
        Help & shortcuts
      </button>
      <button
        className="rail-company"
        disabled={!!member}
        aria-label={member ? company.name : "Switch company, " + company.name}
        onClick={() => setModal("company")}
      >
        <Initial name={company.name} />
        <span>
          {company.name}
          <small>{member ? member.username + " · " + roleLabels[member.role] : "On this PC"}</small>
        </span>
        {!member && <ChevronsUpDown />}
      </button>
    </aside>
  );
  return (
    <div
      className="workspace dark"
      data-compact={prefs.compact || undefined}
      data-chat-open={ask || undefined}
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
      <div className="desk" inert={(mobile && drawer) || (overlay && ask && !picking)}>
        <header className="desk-top">
          {(mobile || !side) && (
            <button aria-label="Open navigation" onClick={toggle} className="icon-btn">
              <PanelLeft size={17} />
            </button>
          )}
          <div className="crumbs">
            <button disabled={!!member} onClick={() => setModal("company")}>
              <Building2 size={14} />
              <span>{company.name}</span>
            </button>
            <ChevronRight />
            <span className="crumb-section">
              {sidebarLinks.find((link) => link.page === active)?.group ?? "Preferences"}
            </span>
            <ChevronRight className="crumb-section" />
            <strong>{label}</strong>
          </div>
          <button className="desk-search" aria-label="Search" onClick={() => setModal("search")}>
            <Search size={14} />
            <span>Search or jump to…</span>
            <kbd>Ctrl K</kbd>
          </button>
          {!restricted && (
            <Menu>
              <MenuTrigger aria-label="Quick create" className="icon-btn quick">
                <Plus size={16} />
                <span>Create</span>
              </MenuTrigger>
              <MenuPopup align="end" className="rv-create">
                {[
                  {
                    label: "Quotation",
                    icon: FileCheck2,
                    action: () => go({ page: "quotations", create: true }),
                  },
                  {
                    label: "Sales invoice",
                    icon: FileText,
                    action: () => go({ page: "compose", kind: "sale" }),
                  },
                  {
                    label: "Purchase order",
                    icon: ClipboardList,
                    action: () => go({ page: "orders", create: true }),
                  },
                  {
                    label: "Receipt or payment",
                    icon: ArrowLeftRight,
                    action: () => go({ page: "allocate" }),
                  },
                  {
                    label: "Advance",
                    icon: Wallet,
                    action: () => go({ page: "advances", create: true }),
                  },
                  {
                    label: "Purchase bill",
                    icon: ReceiptText,
                    action: () => go({ page: "compose", kind: "purchase" }),
                  },
                  {
                    label: "Capture bill from file",
                    icon: FileInput,
                    action: () => go({ page: "capture" }),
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
                  ...(!member
                    ? [{ label: "Company", icon: Building2, action: () => setModal("newCompany") }]
                    : []),
                ].map(({ icon: Icon, label, action }) => (
                  <MenuItem key={label} onClick={action}>
                    <Icon size={15} />
                    {label}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          )}
          {member ? (
            <>
              <span className="text-xs text-muted-foreground">{roleLabels[member.role]}</span>
              <SignOut />
            </>
          ) : (
            <button
              type="button"
              className="icon-btn assistant-toggle"
              onClick={toggleChat}
              aria-label={ask ? "Hide chat panel" : "Open chat panel"}
              aria-expanded={ask}
              aria-controls="raven-chat"
              aria-description="Toggle chat (Ctrl J)"
              aria-keyshortcuts="Control+J"
            >
              {ask ? <PanelRight size={16} /> : <MessagesSquare size={16} />}
              <span>Chat</span>
            </button>
          )}
        </header>
        {prefs.tabs && (
          <WorkspaceTabs
            key={JSON.stringify([company.id, member?.id, member?.role])}
            companyId={company.id}
            member={member}
            navigation={navigation}
            paused={!!modal || !!settings || busy || picking}
            hasOrigin={!!origin}
            route={route}
            go={go}
            active={active}
            label={label ?? active}
          />
        )}
        {backupFailed && (
          <div role="alert" className="rv-sync">
            <span>Daily backup failed. Save a separate copy of your books.</span>
            <Button
              variant="outline"
              onClick={() => p.go({ page: "settings", section: "protection" })}
            >
              Access &amp; backups
            </Button>
          </div>
        )}
        {loadError && (
          <div role="alert" className="rv-sync">
            <span>{loadError} Your open books haven’t changed.</span>
            <Button variant="outline" onClick={dismiss}>
              Dismiss
            </Button>
          </div>
        )}
        {stale && (
          <div role="status" className="rv-sync">
            <span>
              These books changed. Refresh to review the latest entries. Unfinished drafts stay in
              this tab.
            </span>
            <Button variant="outline" disabled={busy} onClick={() => switchTo(company.id)}>
              Refresh books
            </Button>
          </div>
        )}
        {!restricted && (
          <RecurringRunner
            p={p}
            paused={
              stale ||
              !!loadError ||
              !!modal ||
              !!settings ||
              picking ||
              route.page === "banking" ||
              route.page === "control"
            }
          />
        )}
        <main className="@container scrollbar-gutter-both book-pane" ref={content}>
          <div className="book-inner">
            <DraftRecovery
              key={JSON.stringify([company.id, member?.id, member?.role])}
              p={p}
              stale={stale || !!loadError}
            />
            <BookPage route={route}>
              <Suspense fallback={<div className="p-6 text-muted-foreground">Opening…</div>}>
                <Activity mode={origin || listOrigin ? "hidden" : "visible"}>
                  {register.page === "home" ? (
                    <Overview {...p} route={register} />
                  ) : register.page === "control" ? (
                    <ControlCentre {...p} route={register} stale={stale || !!loadError} />
                  ) : register.page === "sales" || register.page === "purchases" ? (
                    <DocumentList
                      key={register.page + (register.filter ?? "")}
                      {...p}
                      route={register}
                    />
                  ) : register.page === "gst" ? (
                    <GstPage key={register.month ?? "default"} {...p} route={register} />
                  ) : register.page === "portal" && !register.invoiceId ? (
                    <PortalRegister {...p} route={register} />
                  ) : register.page === "contacts" ? (
                    <Accounts {...p} route={register} />
                  ) : register.page === "gstrmatch" ? (
                    <GstrMatch key={register.month ?? "default"} {...p} route={register} />
                  ) : null}
                </Activity>
                {route.page === "daybook" ? (
                  <DayBook {...p} />
                ) : route.page === "portal" && route.invoiceId ? (
                  <PortalRegister key={JSON.stringify(route)} {...p} />
                ) : route.page === "advances" ? (
                  <AdvancesPage key={JSON.stringify(route)} {...p} />
                ) : route.page === "allocate" ? (
                  <PaymentAllocation
                    key={refreshed + ":" + (route.partyId ?? "") + route.kind}
                    {...p}
                  />
                ) : route.page === "orders" ? (
                  <PurchaseOrdersPage
                    key={refreshed + ":" + (route.id ?? (route.create ? "create" : "browse"))}
                    {...p}
                  />
                ) : route.page === "capture" ? (
                  <PurchaseCapture key={books.company.id} {...p} go={(next) => go(next, true)} />
                ) : route.page === "notes" ? (
                  <NotesPage
                    key={
                      refreshed +
                      ":" +
                      (route.id ?? route.invoiceId ?? (route.create ? "create" : "browse"))
                    }
                    {...p}
                  />
                ) : route.page === "quotations" ? (
                  <QuotationsPage
                    key={
                      refreshed +
                      ":" +
                      (route.id ??
                        (route.create ? JSON.stringify(route.suggestion ?? "create") : "browse"))
                    }
                    {...p}
                  />
                ) : route.page === "inventory" ? (
                  <InventoryPage key={route.create ? "create" : "browse"} {...p} />
                ) : route.page === "vouchers" ? (
                  <VouchersPage
                    key={
                      route.expense
                        ? JSON.stringify(route.expense)
                        : route.create
                          ? "create"
                          : "browse"
                    }
                    {...p}
                  />
                ) : route.page === "banking" ? (
                  <ReconciliationPage {...p} />
                ) : route.page === "ageing" ? (
                  <AgeingPage {...p} />
                ) : route.page === "yearEnd" ? (
                  <YearEndPage key={company.id} {...p} />
                ) : route.page === "openings" ? (
                  <OpeningImportPage key={company.id} {...p} />
                ) : route.page === "audit" ? (
                  <AuditPage {...p} />
                ) : route.page === "import" ? (
                  <ImportPage {...p} />
                ) : route.page === "gst" ||
                  route.page === "gstrmatch" ||
                  route.page === "contacts" ||
                  route.page === "portal" ||
                  route.page === "home" ||
                  route.page === "sales" ||
                  route.page === "purchases" ? null : route.page === "template" ||
                  route.page === "compose" ||
                  route.page === "invoice" ? (
                  <Billing
                    key={refreshed + ":" + styleRevision}
                    {...p}
                    {...(origin && { origin })}
                  />
                ) : (
                  <Accounts {...p} />
                )}
              </Suspense>
            </BookPage>
          </div>
        </main>
      </div>
      <aside
        id="raven-chat"
        className="chat-pane rt-workspace"
        aria-label="Raven assistant"
        hidden={!ask}
        style={{ width: chatWidth }}
      >
        {ask && (
          <button
            className="chat-resize"
            aria-label="Resize chat panel"
            aria-description="Drag or use arrow keys to resize. Double-click to reset."
            onPointerDown={(e) => {
              if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                resize(window.innerWidth - e.clientX);
            }}
            onDoubleClick={() => resize(424)}
            onKeyDown={(e) => {
              if (e.key === "Home" || e.key === "Enter") resize(424);
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                resize(
                  (e.currentTarget.parentElement?.offsetWidth ?? chatWidth) +
                    (e.key === "ArrowLeft" ? 24 : -24),
                );
              }
            }}
          />
        )}
        {!member && chat !== undefined && (
          <ChatPanel
            applyInvoiceStyle={(style) => {
              if (busy || !canLeaveReview()) return false;
              const { id, template } = books.company;
              const key = id + ":template";
              const current = (billingDrafts.get(key) as typeof template | undefined) ?? template;
              billingDrafts.set(key, { ...current, ...style }, undefined, {
                collection: "template",
                companyId: id,
                record: template,
              });
              setStyleRevision((n) => n + 1);
              go({ page: "template" }, true);
              showAsk(false);
              return true;
            }}
            onPickingChange={setPicking}
            close={toggleChat}
            p={p}
            visible={ask}
            follow={go}
          />
        )}
      </aside>
      {denied && (
        <Modal title="Account permissions" close={() => deny("")}>
          <p>{denied}</p>
        </Modal>
      )}
      {!member && settings && (
        <SettingsDialog
          p={p}
          initial={settings.section ?? "general"}
          close={() => {
            if (!busy) setSettings(undefined);
          }}
          preferences={prefs}
          update={updatePreferences}
          entries={entries}
        />
      )}
      {modal === "search" && <Find books={books} go={go} close={close} />}
      {modal === "help" && <GuideDialog go={go} close={close} />}
      {!member && modal === "company" && (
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
                  if (c.id !== company.id && canLeaveReview()) switchTo(c.id);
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
      {!member && modal === "newCompany" && (
        <Modal title="Add company" close={close} wide>
          <CompanyForm
            save={async (command) => {
              if (!canLeaveReview())
                throw new Error("Company creation cancelled. Your bill review is still open.");
              return save(command);
            }}
            busy={busy}
            done={close}
          />
        </Modal>
      )}
      {typeof modal === "object" &&
        ("contact" in modal ? (
          <ContactDialog
            companyId={books.company.id}
            action={modal.contact}
            close={() => setModal(undefined)}
            save={save}
            busy={busy}
          />
        ) : (
          <PaymentDialog
            invoice={modal.payment}
            suggestion={modal.suggestion}
            payments={books.payments}
            close={() => setModal(undefined)}
            save={save}
            busy={busy}
          />
        ))}
    </div>
  );
}

async function request(
  path: string,
  user: string,
  { body, base, cancel }: { body?: string; base?: Books; cancel?: AbortSignal },
): Promise<Books> {
  const deadline = AbortSignal.timeout(25000);
  const res = await fetch(path, {
    headers: {
      "X-Aara": "1",
      "Content-Type": "application/json",
      "X-Raven-Result": body ? "changes-v1" : "pages-v1",
      "X-Raven-User": user,
    },
    ...(body ? { method: "POST", body } : {}),
    signal: cancel ? AbortSignal.any([cancel, deadline]) : deadline,
  });
  const paged = res.ok && res.headers.get("content-type")?.startsWith("application/x-ndjson");
  const value = await (paged ? readBookPages(res) : res.json()).catch(() => {
    throw new Error(
      "The transfer was interrupted. Refresh your books and check recent entries before retrying.",
    );
  });
  if (res.status === 401 || res.status === 409) window.dispatchEvent(new Event("raven-access"));
  if (res.status === 409) window.dispatchEvent(new Event("raven-revision-check"));
  if (!res.ok) throw new Error(value.error || "Unable to open your books.");
  if (base && value.kind === "voucher-v1") return mergeVoucher(base, value);
  const books: Books = base && value.kind === "changes-v1" ? mergeChanges(base, value) : value;
  if (
    !Array.isArray(books.portalRecords) ||
    !Array.isArray(books.advances) ||
    !Array.isArray(books.customAccounts) ||
    !Array.isArray(books.vouchers) ||
    !Array.isArray(books.audit) ||
    !Array.isArray(books.quotations) ||
    !Array.isArray(books.orders) ||
    !Array.isArray(books.notes)
  )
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
  const member = useContext(TeamMember);
  const user = member?.id ?? "owner";
  const [data, setData] = useState<Books>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshed, setRefreshed] = useState(0);
  const [loading, setLoading] = useState<AbortController>();
  const [review, setReview] = useState<{ next: Books; conflicts: DraftConflict[] }>();
  const active = useRef(false);
  const retry = useRef({ key: "", id: "" });
  function accept(next: Books) {
    setData(next);
    try {
      if (next.company && !member) localStorage.setItem("aara.company", next.company.id);
    } catch {
      /* Saving a preference must not turn a successful posting into a failed request. */
    }
  }
  async function load(companyId: string | null) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    const controller = new AbortController();
    setLoading(controller);
    fail("");
    try {
      const next = await request(
        "/api/books" + (companyId ? "?companyId=" + encodeURIComponent(companyId) : ""),
        user,
        { cancel: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (companyId && next.company?.id !== companyId)
        throw new Error("The requested company was unavailable.");
      if (data?.company && data.company.id === companyId && next.revision < data.revision)
        throw new Error("Received an older version of these books.");
      const conflicts = draftConflicts(next);
      if (conflicts.length) {
        setReview({ next, conflicts });
        return;
      }
      if (data) setRefreshed((value) => value + 1);
      accept(next);
    } catch (err) {
      if (!controller.signal.aborted)
        fail(err instanceof Error ? err.message : "Cannot load company.");
    } finally {
      active.current = false;
      setBusy(false);
      setLoading(undefined);
    }
  }
  const initialLoad = useStableCallback(() =>
    load(member?.companyId ?? preference("aara.company")),
  );
  useEffect(() => {
    void initialLoad();
    return () => {
      window.dispatchEvent(new Event("raven-clear-drafts"));
    };
  }, [initialLoad]);
  const save: ScreenProps["save"] = async (command) => {
    if (review) throw new Error("Resolve the draft changes before saving.");
    if (member && !canSave(member, command))
      throw new Error(
        "This action is unavailable for your " +
          roleLabels[member.role].toLowerCase() +
          " account.",
      );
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
      const next = await request("/api/command", user, {
        body: JSON.stringify({ ...payload, requestId: retry.current.id }),
        ...(!create && { base: data }),
      });
      if (!create && next.revision > data.revision + 1) {
        window.dispatchEvent(new Event("raven-revision-check"));
        throw new Error(
          "This entry was already saved. More changes followed. Refresh and check the audit history before entering anything again.",
        );
      }
      retry.current = { key: "", id: "" };
      accept(next);
      return next;
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  if (error && !data)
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
    <>
      <Shell
        key={data.company.id}
        books={{ ...data, company: data.company }}
        busy={busy || !!review}
        refreshed={refreshed}
        loadError={error}
        dismiss={() => fail("")}
        save={save}
        switchTo={(id) => void load(id)}
      />
      {loading && (
        <Modal title="Refreshing books…" close={() => loading.abort()}>
          <p role="status">Checking for changes to your drafts.</p>
        </Modal>
      )}
      {review && (
        <DraftReview
          books={review.next}
          conflicts={review.conflicts}
          cancel={() => setReview(undefined)}
          apply={(choices) => {
            setReview(undefined);
            if (!review.conflicts.every((conflict) => conflict.current())) {
              fail("A draft changed during review. Refresh again.");
              return;
            }
            review.conflicts.forEach((conflict, index) => conflict.resolve(choices[index]!));
            setRefreshed((value) => value + 1);
            accept(review.next);
          }}
        />
      )}
    </>
  );
}
// Text fields can match :focus-visible even on a mouse click.
document.addEventListener(
  "pointerdown",
  () => {
    delete document.documentElement.dataset.keyboard;
  },
  true,
);
document.addEventListener(
  "keydown",
  (event) => {
    const typing =
      event.target instanceof HTMLElement &&
      event.target.closest("input,textarea,[contenteditable]");
    if (
      event.key === "Tab" ||
      event.key === "F4" ||
      (event.key === "Enter" && (event.ctrlKey || event.metaKey)) ||
      (event.key.startsWith("Arrow") &&
        (!typing ||
          (["ArrowDown", "ArrowUp"].includes(event.key) && typing.closest(".date-field")))) ||
      ((event.ctrlKey || event.metaKey) &&
        ["j", "k", "b", ","].includes(event.key.toLowerCase())) ||
      (event.altKey && ["n", "p", "v", "r"].includes(event.key.toLowerCase()))
    )
      document.documentElement.dataset.keyboard = "true";
  },
  true,
);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AccessGate>
      <App />
    </AccessGate>
  </StrictMode>,
);
