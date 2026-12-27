import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { LayoutDashboard, RotateCcw, X } from "lucide-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { Route } from "./books";
import type { Member } from "./members";
import {
  restoreWorkspace,
  tabDestination,
  workspaceKey,
  workspaceSection,
  workspaceSnapshot,
  type Tab,
  type WorkspaceNavigation,
} from "./tabDestination";
import "./workspaceTabs.css";

type Tabs = { open: Tab[]; closed: Tab[] };

function loadWorkspace(key: string, member: Member | undefined, navigation: WorkspaceNavigation) {
  try {
    return restoreWorkspace(localStorage.getItem(key), member, navigation);
  } catch {
    return restoreWorkspace(null, member, navigation);
  }
}

export function initialWorkspaceRoute(
  companyId: string,
  member: Member | undefined,
  navigation: WorkspaceNavigation,
) {
  return loadWorkspace(workspaceKey(companyId, member), member, navigation).current;
}

function visit(tabs: Tabs, tab: Tab): Tabs {
  const current = tabs.open.findIndex((t) => t.active === tab.active);
  const previous = tabs.open[current] ?? tabs.closed.find((t) => t.active === tab.active);
  const next = { ...tab, route: tabDestination(tab.route, previous?.route) };
  return {
    open: current < 0 ? [...tabs.open, next] : tabs.open.with(current, next),
    closed: tabs.closed.filter((t) => t.active !== tab.active),
  };
}

type WorkspaceProps = Tab & {
  go: (route: Route) => void;
  companyId: string;
  member: Member | undefined;
  navigation: WorkspaceNavigation;
  paused: boolean;
  hasOrigin: boolean;
};

export function WorkspaceTabs({
  route,
  active,
  label,
  go,
  companyId,
  member,
  navigation,
  paused,
  hasOrigin,
}: WorkspaceProps) {
  const key = workspaceKey(companyId, member);
  const [tabs, setTabs] = useState(() => ({
    ...visit(
      { open: loadWorkspace(key, member, navigation).open, closed: [] },
      { route, active, label },
    ),
    current: route,
  }));
  const [closing, setClosing] = useState<Tabs>();
  // A capture review can cancel navigation. Only close the current tab if the route changed.
  if (route !== tabs.current)
    setTabs({ ...visit(closing ?? tabs, { route, active, label }), current: route });
  if (closing) setClosing(undefined);

  const { open, closed } = tabs;
  const snapshot = workspaceSnapshot(open, active);
  useEffect(() => {
    try {
      localStorage.setItem(key, snapshot);
    } catch {
      // Keep the live tabs usable when this device blocks storage.
    }
  }, [key, snapshot]);
  const last = closed.at(-1);
  const strip = useRef<HTMLDivElement>(null);
  const focusTab = useRef(false);
  useLayoutEffect(() => {
    const list = strip.current;
    const item = list?.children[open.findIndex((tab) => tab.active === active)];
    const button = item?.querySelector(".rv-tab-link");
    if (!list || !item || !(button instanceof HTMLButtonElement)) return;
    if (focusTab.current) {
      button.focus({ preventScroll: true });
      focusTab.current = false;
    }
    const reveal = () => {
      const viewport = list.getBoundingClientRect();
      const tab = item.getBoundingClientRect();
      if (tab.left < viewport.left) list.scrollLeft += tab.left - viewport.left;
      else if (tab.right > viewport.right) list.scrollLeft += tab.right - viewport.right;
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(list);
    return () => resize.disconnect();
  }, [active, open]);

  function select(tab: Tab) {
    if (tab.active === active) return;
    focusTab.current = true;
    go(tab.route);
  }
  function close(index: number) {
    const tab = open[index];
    if (!tab || tab.active === "home") return;
    const remaining = open.filter((t) => t !== tab);
    const neighbor = remaining[index] ?? remaining.at(-1);
    if (!neighbor) return;
    focusTab.current = true;
    const destination = workspaceSection(tab.active);
    const next = {
      open: remaining,
      closed: destination ? [...closed, { ...tab, route: destination }] : closed,
    };
    if (tab.active === active) {
      setClosing(next);
      select(neighbor);
    } else {
      setTabs({ ...next, current: route });
    }
  }
  const shortcut = useStableCallback((event: KeyboardEvent) => {
    if (
      paused ||
      !event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.metaKey ||
      event.defaultPrevented ||
      event.isComposing ||
      open.length < 2 ||
      strip.current?.closest("[inert]") ||
      document.querySelector("dialog[open]") ||
      (event.target instanceof Element &&
        event.target.closest(
          "#raven-chat,input,textarea,select,[contenteditable],[role=combobox],[role=listbox],[role=menu]",
        ))
    )
      return;
    const index = open.findIndex((tab) => tab.active === active);
    let next: Tab | undefined;
    if (event.key === "ArrowLeft" && !hasOrigin)
      next = open[(index + open.length - 1) % open.length];
    else if (event.key === "ArrowRight") next = open[(index + 1) % open.length];
    else if (/^[1-9]$/.test(event.key)) next = open[Number(event.key) - 1];
    if (!next) return;
    event.preventDefault();
    if (!event.repeat) select(next);
  });
  useEffect(() => {
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [shortcut]);

  function keyboard(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    const keys: Record<string, number> = {
      ArrowLeft: (index + open.length - 1) % open.length,
      ArrowRight: (index + 1) % open.length,
      Home: 0,
      End: open.length - 1,
    };
    if (event.key === "Delete") {
      event.preventDefault();
      if (!event.repeat) close(index);
    } else {
      const next = open[keys[event.key] ?? -1];
      if (!next) return;
      event.preventDefault();
      select(next);
    }
  }
  if (open.length === 1 && !last) return null;
  return (
    <nav
      className="rv-workspace-tabs"
      aria-label="Workspace tabs"
      aria-description="Use Alt and a number from 1 to 9 to switch tabs."
    >
      <div className="rv-tab-strip" ref={strip}>
        {open.map((tab, index) => {
          const current = active === tab.active;
          const home = tab.active === "home";
          return (
            <div className="rv-tab" key={tab.active} data-current={current || undefined}>
              <button
                type="button"
                className="rv-tab-link"
                aria-current={current ? "page" : undefined}
                aria-label={"Switch to " + tab.label}
                aria-keyshortcuts={index < 9 ? "Alt+" + (index + 1) : undefined}
                aria-description={
                  home
                    ? "Use arrow keys to switch tabs."
                    : "Use arrow keys to switch tabs. Delete closes this tab."
                }
                tabIndex={current ? 0 : -1}
                onKeyDown={(event) => keyboard(event, index)}
                onClick={() => select(tab)}
              >
                {home ? <LayoutDashboard size={14} aria-hidden /> : tab.label}
                {index < 9 && <kbd aria-hidden>Alt {index + 1}</kbd>}
              </button>
              {!home && (
                <button
                  type="button"
                  className="rv-tab-close"
                  aria-label={"Close " + tab.label + " tab"}
                  tabIndex={current ? 0 : -1}
                  onClick={() => close(index)}
                >
                  <X size={13} aria-hidden />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {last && (
        <Tooltip>
          <TooltipTrigger
            className="rv-tab-reopen"
            aria-label={"Reopen " + last.label + " tab"}
            onClick={() => select(last)}
          >
            <RotateCcw size={14} aria-hidden />
          </TooltipTrigger>
          <TooltipPopup describesTrigger={false}>Reopen {last.label}</TooltipPopup>
        </Tooltip>
      )}
    </nav>
  );
}
