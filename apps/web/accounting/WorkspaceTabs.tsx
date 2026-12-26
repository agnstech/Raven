import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { LayoutDashboard, RotateCcw, X } from "lucide-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import type { Route } from "./books";
import { tabDestination } from "./tabDestination";
import "./workspaceTabs.css";

type Tab = { active: Route["page"]; label: string; route: Route };
type Tabs = { open: Tab[]; closed: Tab[] };

function visit(tabs: Tabs, tab: Tab): Tabs {
  const current = tabs.open.findIndex((t) => t.active === tab.active);
  const previous = tabs.open[current] ?? tabs.closed.find((t) => t.active === tab.active);
  const next = { ...tab, route: tabDestination(tab.route, previous?.route) };
  return {
    open: current < 0 ? [...tabs.open, next] : tabs.open.with(current, next),
    closed: tabs.closed.filter((t) => t.active !== tab.active),
  };
}

export function WorkspaceTabs({ route, active, label, go }: Tab & { go: (route: Route) => void }) {
  const [tabs, setTabs] = useState(() => ({
    ...visit({ open: [], closed: [] }, { route, active, label }),
    current: route,
  }));
  if (route !== tabs.current) setTabs({ ...visit(tabs, { route, active, label }), current: route });

  const { open, closed } = tabs;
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
    setTabs({ ...tabs, open: remaining, closed: [...closed, tab] });
    if (tab.active === active) select(neighbor);
  }
  function keyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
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
    <nav className="rv-workspace-tabs" aria-label="Workspace tabs">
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
