import { ControlSelect } from "./ControlSelect";
import { useRef, useLayoutEffect, useState } from "react";
import { Cable, Check, Star, Globe, RefreshCw } from "lucide-react";
import { OpenAI, ClaudeAI, OllamaIcon } from "~/components/Icons";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import { EffortGlyph } from "~/components/chat/EffortGlyph";
import type { Provider, Selection, Model } from "./chat";

import { Toolbar } from "@base-ui/react/toolbar";
import {
  Combobox,
  ComboboxSearchInput,
  ComboboxItem,
  ComboboxListVirtualized,
} from "~/components/ui/combobox";
import "./ModelMenu.css";

const symbols = {
  codex: OpenAI,
  browser: Globe,
  ollama: OllamaIcon,
  claude: ClaudeAI,
  compatible: Cable,
};
export function ProviderMark({ kind }: { kind: Provider["kind"] }) {
  const Icon = symbols[kind];
  return (
    <span className={"aa-provider " + kind}>
      <Icon width={15} height={15} className={kind === "compatible" ? "fill-none!" : ""} />
    </span>
  );
}
interface Props {
  providers: Provider[];
  choice: Selection;
  pick: (x: Selection) => void;
  close: () => void;
  refresh: () => void;
  loading: boolean;
  install: () => void;
  installing: boolean;
}
function favorites() {
  try {
    const ids = JSON.parse(localStorage.getItem("raven.starred") ?? "[]");
    return new Set<string>(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set<string>();
  }
}
export function Level({ model, effort }: { model: Model; effort: string }) {
  const levels = model.efforts ?? [];
  const n = levels.indexOf(effort);
  return levels.length && n >= 0 ? <EffortGlyph count={levels.length} filled={n + 1} /> : null;
}
export function ModelMenu({
  providers,
  choice,
  pick,
  refresh,
  loading,
  installing,
  install,
  close,
}: Props) {
  const [stars, setStars] = useState(favorites);
  const [temporary, setTemporary] = useState(false);
  const [query, search] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const highlight = useRef<string | null>(null);
  const [hint, showHint] = useState<{ name: string; top: number }>();
  const current = providers.find((p) => p.id === choice.provider);
  const selected = current?.models.find((m) => m.id === choice.model);
  const all = providers.flatMap((p, i) =>
    p.models.map((m) => ({ p, m, key: p.id + "/" + m.id, badge: p.account ? i + 1 : null })),
  );
  const [tab, view] = useState(() =>
    all.some((x) => stars.has(x.key)) ? "favorites" : choice.provider,
  );
  const provider = providers.find((p) => p.id === tab) ?? current ?? providers[0];
  const starred = tab === "favorites";
  const active = starred ? "favorites" : provider?.id;
  const searching = !!query.trim();
  const items = searching
    ? rankModelPickerSearch(all, query, ({ p, m, key }) => ({
        driverKind: p.kind,
        providerDisplayName: p.name + " " + (p.account ?? ""),
        name: m.name,
        slug: m.id,
        isFavorite: stars.has(key),
      }))
    : all.filter((x) => (starred ? stars.has(x.key) : x.p === provider));
  const key = choice.provider + "/" + choice.model;
  const levels = selected?.efforts ?? [];
  const effort = levels.includes(choice.effort) ? choice.effort : "";

  useLayoutEffect(() => {
    const target = matchMedia("(pointer: coarse)").matches ? ref.current : input.current;
    target?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (!active) return;
    ref.current
      ?.querySelector(".rt-rail [aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function choose(id: string) {
    view(id);
    search("");
    showHint(undefined);
    const account = providers.find((p) => p.id === id);
    if (account && account.id !== choice.provider) {
      const model = account.models.find((m) => m.id === choice.model) ?? account.models[0];
      selectModel(account, model);
    }
    if (!matchMedia("(pointer: coarse)").matches) input.current?.focus({ preventScroll: true });
  }
  function selectModel(account: Provider, model: Model | undefined) {
    pick({
      provider: account.id,
      model: model?.id ?? "",
      effort: model?.efforts?.includes(choice.effort) ? choice.effort : "",
    });
  }
  function apply(next: string | null) {
    const x = items.find((x) => x.key === next);
    if (!x) return;
    if (next !== key) selectModel(x.p, x.m);
    if (searching) {
      view(x.p.id);
      search("");
    }
    requestAnimationFrame(() => {
      ref.current
        ?.querySelector<HTMLButtonElement>('[data-effort-row][aria-checked="true"]')
        ?.focus({ preventScroll: true });
      ref.current
        ?.querySelector('[data-effort-row][aria-checked="true"]')
        ?.scrollIntoView({ block: "nearest" });
    });
  }
  function toggleFavorite(id: string) {
    const next = new Set(stars);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setStars(next);
    try {
      localStorage.setItem("raven.starred", JSON.stringify([...next]));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  function describe(button: HTMLButtonElement) {
    if (matchMedia("(pointer: coarse)").matches) return;
    showHint({
      name: button.ariaLabel ?? "",
      top: button.getBoundingClientRect().top - (ref.current?.getBoundingClientRect().top ?? 0) + 3,
    });
  }
  return (
    <div
      className="rt-picker"
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label="Choose provider and model"
      onKeyDownCapture={(e) => {
        if (
          e.nativeEvent.isComposing ||
          (e.target instanceof Element && e.target.closest(".control-positioner"))
        )
          return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.stopPropagation();
          e.preventDefault();
          const rail = ["favorites", ...providers.filter((p) => p.models.length).map((p) => p.id)];
          const i = rail.indexOf(active ?? "");
          choose(rail[(i + (e.key === "ArrowDown" ? 1 : -1) + rail.length) % rail.length]!);
        }
      }}
    >
      <div className="rt-dock">
        <div data-model-picker-content className="rt-browser">
          {hint && (
            <span aria-hidden className="rt-tip" style={{ top: hint.top }}>
              {hint.name}
            </span>
          )}
          <Toolbar.Root
            orientation="vertical"
            aria-label="Providers"
            className="rt-rail"
            data-model-picker-sidebar
            onScroll={() => showHint(undefined)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                input.current?.focus();
              }
            }}
          >
            <Toolbar.Button
              aria-pressed={starred}
              aria-label="Favorites"
              onClick={() => choose("favorites")}
              onMouseEnter={(e) => describe(e.currentTarget)}
              onMouseLeave={() => showHint(undefined)}
            >
              <Star size={20} fill="currentColor" />
            </Toolbar.Button>
            <hr />
            {providers.map((p, i) => (
              <Toolbar.Button
                key={p.id}
                data-model-picker-provider={p.id}
                aria-pressed={active === p.id}
                aria-label={[p.name, p.account].filter(Boolean).join(" · ")}
                data-offline={!p.models.length || undefined}
                onFocus={(e) => describe(e.currentTarget)}
                onBlur={() => showHint(undefined)}
                onMouseEnter={(e) => describe(e.currentTarget)}
                onMouseLeave={() => showHint(undefined)}
                onClick={() => choose(p.id)}
              >
                <ProviderMark kind={p.kind} />
                {p.account && <b>{i + 1}</b>}
              </Toolbar.Button>
            ))}
          </Toolbar.Root>
          <Combobox<string>
            inline
            open
            autoHighlight
            items={all.map((x) => x.key)}
            filteredItems={items.map((x) => x.key)}
            filter={null}
            inputValue={query}
            value={selected ? key : null}
            onItemHighlighted={(value) => {
              highlight.current = value ?? null;
            }}
            onValueChange={apply}
          >
            <div className="rt-models">
              <ComboboxSearchInput
                aria-label="Search models"
                ref={input}
                placeholder="Search models..."
                value={query}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) {
                    e.preventBaseUIHandler?.();
                    e.stopPropagation();
                    return;
                  }
                  if (e.altKey || e.ctrlKey || e.metaKey) return;
                  if (
                    (e.key === "ArrowLeft" && !query && !e.shiftKey) ||
                    (e.key === "Tab" && e.shiftKey)
                  ) {
                    e.preventDefault();
                    ref.current
                      ?.querySelector<HTMLButtonElement>(".rt-rail [aria-pressed=true]")
                      ?.focus();
                  }
                  if (
                    e.key === "Enter" ||
                    (e.key === "ArrowRight" &&
                      !e.shiftKey &&
                      e.currentTarget.selectionStart === query.length)
                  ) {
                    e.preventBaseUIHandler?.();
                    e.preventDefault();
                    apply(highlight.current ?? items[0]?.key ?? null);
                  }
                  e.stopPropagation();
                }}
              />
              <ComboboxListVirtualized flush className="rt-list" aria-label="Models">
                {items.map(({ p, m, key: id, badge }, i) => (
                  <ComboboxItem
                    index={i}
                    value={id}
                    selectedFill={false}
                    className="rt-item"
                    key={id}
                    aria-label={[m.name, p.name, p.account].filter(Boolean).join(", ")}
                  >
                    <ProviderMark kind={p.kind} />
                    {badge && (
                      <span aria-hidden className="rt-account">
                        {badge}
                      </span>
                    )}
                    <span className="rt-name">{m.name}</span>
                    {id === key && <Check size={14} />}
                    {(starred || searching) && (p.account || p.kind === "compatible") && (
                      <small>{p.account ?? p.name}</small>
                    )}
                    <button
                      className="rt-star"
                      aria-label={
                        (stars.has(id) ? "Remove from favorites " : "Add to favorites ") + m.name
                      }
                      aria-pressed={stars.has(id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleFavorite(id);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <Star size={14} fill={stars.has(id) ? "currentColor" : "none"} />
                    </button>
                  </ComboboxItem>
                ))}
              </ComboboxListVirtualized>
              {!items.length && (
                <div className="rt-list">
                  <p role="status">
                    {loading
                      ? "Refreshing providers…"
                      : searching
                        ? "No models found"
                        : starred
                          ? "No favorites yet"
                          : provider?.setup || "No available models."}
                  </p>
                  {!searching &&
                    !starred &&
                    provider?.kind === "browser" &&
                    provider.setup?.startsWith("Download") && (
                      <button className="rt-install" disabled={installing} onClick={install}>
                        {installing ? "Preparing model…" : "Download on-device AI"}
                      </button>
                    )}
                </div>
              )}
            </div>
          </Combobox>
        </div>
        <div data-model-picker-effort className="rt-levels">
          <header>
            Effort <span>{selected?.name}</span>
          </header>
          <div
            role="radiogroup"
            aria-label="Reasoning effort"
            onKeyDown={(e) => {
              if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                input.current?.focus();
                return;
              }
              const rows = Array.from(e.currentTarget.querySelectorAll("button"));
              const i = rows.indexOf(e.target as HTMLButtonElement);
              const next =
                e.key === "ArrowDown"
                  ? rows[Math.min(i + 1, rows.length - 1)]
                  : e.key === "ArrowUp"
                    ? rows[Math.max(i - 1, 0)]
                    : e.key.length === 1 && e.key.trim()
                      ? [...rows.slice(i + 1), ...rows.slice(0, i + 1)].find((row) =>
                          row.dataset.effortLevel?.toLowerCase().startsWith(e.key.toLowerCase()),
                        )
                      : null;
              if (!next) return;
              e.preventDefault();
              e.stopPropagation();
              next.focus();
            }}
          >
            {levels.length ? (
              ["", ...levels].map((e) => {
                const label =
                  e === "xhigh" ? "Extra high" : e ? e[0]!.toUpperCase() + e.slice(1) : "Auto";
                return (
                  <button
                    key={e}
                    role="radio"
                    data-effort-row
                    data-effort-level={label}
                    tabIndex={effort === e ? 0 : -1}
                    aria-checked={effort === e}
                    onClick={() => pick({ ...choice, effort: e })}
                  >
                    {e && selected && <Level model={selected} effort={e} />}
                    {label}
                    {e === effort && <Check size={14} />}
                  </button>
                );
              })
            ) : (
              <p>No effort levels</p>
            )}
          </div>
        </div>
      </div>
      {temporary && (
        <div className="rt-warning" role="status">
          Favorites could not be saved in this browser.
        </div>
      )}
      <footer>
        {!starred && provider ? (
          <label>
            <ProviderMark kind={provider.kind} />
            <ControlSelect
              aria-label="Provider account"
              value={provider.id}
              onChange={(e) => choose(e.target.value)}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.account ? " · " + p.account : ""}
                </option>
              ))}
            </ControlSelect>
          </label>
        ) : (
          <span>Favorites</span>
        )}
        <button aria-label="Refresh providers" disabled={loading} onClick={refresh}>
          <RefreshCw className={loading ? "animate-spin" : ""} size={14} />
        </button>
        <button aria-label="Close models" onClick={close}>
          Done
        </button>
      </footer>
    </div>
  );
}
