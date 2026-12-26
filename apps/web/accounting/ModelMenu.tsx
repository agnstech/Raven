import { useRef, useLayoutEffect, useState } from "react";
import { Cable, Check, Star, Globe, Settings2, X } from "lucide-react";
import { OpenAI, ClaudeAI, OllamaIcon } from "~/components/Icons";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import { Button } from "~/components/ui/button";
import type { Provider, Selection } from "./chat";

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
  settings: () => void;
  loading: boolean;
  defaultChoice: Selection;
}
function favorites() {
  try {
    const ids = JSON.parse(localStorage.getItem("raven.starred") ?? "[]");
    return new Set<string>(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set<string>();
  }
}
export function ModelMenu({
  providers,
  choice,
  defaultChoice,
  pick,
  loading,
  settings,
  close,
}: Props) {
  const [stars, setStars] = useState(favorites);
  const [temporary, setTemporary] = useState(false);
  const [query, search] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const highlight = useRef<string | null>(null);
  const current = providers.find((p) => p.id === choice.provider);
  const selected = current?.models.find((m) => m.id === choice.model);
  const all = providers.flatMap((p) => p.models.map((m) => ({ p, m, key: p.id + "/" + m.id })));
  const items = query.trim()
    ? rankModelPickerSearch(all, query, ({ p, m, key }) => ({
        driverKind: p.kind,
        providerDisplayName: p.name + " " + (p.account ?? ""),
        name: m.name,
        slug: m.id,
        isFavorite: stars.has(key),
      }))
    : all.toSorted((a, b) => Number(stars.has(b.key)) - Number(stars.has(a.key)));
  const key = choice.provider + "/" + choice.model;
  useLayoutEffect(() => {
    const target = matchMedia("(pointer: coarse)").matches ? ref.current : input.current;
    target?.focus({ preventScroll: true });
  }, []);

  function apply(next: string | null) {
    const x = items.find((item) => item.key === next);
    if (!x || loading) return;
    const effort =
      defaultChoice.provider === x.p.id && defaultChoice.model === x.m.id
        ? defaultChoice.effort
        : "";
    pick({ provider: x.p.id, model: x.m.id, effort: x.m.efforts?.includes(effort) ? effort : "" });
    close();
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

  return (
    <div
      className="rt-picker"
      data-model-picker-content
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label="Choose a model for this chat"
      onKeyDownCapture={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <header className="flex items-center gap-2 px-3 pt-2 text-xs text-muted-foreground">
        <div className="min-w-0 flex-1">
          <span className="font-medium text-foreground">Model for this chat</span>
          {current && selected && (
            <p className="mt-0.5 [overflow-wrap:anywhere]">
              {[current.name, current.account, choice.effort].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        {selected && (
          <button
            className="rt-star"
            aria-label={
              (stars.has(key) ? "Remove from favorites " : "Add to favorites ") + selected.name
            }
            aria-pressed={stars.has(key)}
            onClick={() => toggleFavorite(key)}
          >
            <Star size={14} fill={stars.has(key) ? "currentColor" : "none"} />
          </button>
        )}
        <Button variant="ghost-muted" size="compact" onClick={settings} aria-label="AI settings">
          <Settings2 />
          Settings
        </Button>
        <Button variant="ghost-muted" size="icon-xs" aria-label="Close models" onClick={close}>
          <X />
        </Button>
      </header>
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
        <ComboboxSearchInput
          aria-label="Search models"
          ref={input}
          placeholder="Search models…"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              e.preventBaseUIHandler?.();
              e.stopPropagation();
              return;
            }
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key === "Enter") {
              e.preventBaseUIHandler?.();
              e.preventDefault();
              apply(highlight.current ?? items[0]?.key ?? null);
            }
            e.stopPropagation();
          }}
        />
        <ComboboxListVirtualized flush className="rt-list" aria-label="Models">
          {items.map(({ p, m, key: id }, i) => (
            <ComboboxItem
              index={i}
              value={id}
              selectedFill={false}
              className="rt-item"
              key={id}
              disabled={loading}
              aria-label={[m.name, p.name, p.account].filter(Boolean).join(", ")}
              title={[m.name, p.name, p.account].filter(Boolean).join(" · ")}
            >
              <ProviderMark kind={p.kind} />
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              <small className="max-w-[32%] truncate text-xs text-muted-foreground">{p.name}</small>
              {id === key && <Check size={14} />}
            </ComboboxItem>
          ))}
        </ComboboxListVirtualized>
        {!items.length && (
          <p role="status" className="px-4 py-5 text-center text-[13px] text-muted-foreground">
            {loading
              ? "Checking models…"
              : query.trim()
                ? "No matching models"
                : "Choose a provider and profile in AI settings."}
          </p>
        )}
      </Combobox>
      {temporary && (
        <p className="px-3 pb-2 text-xs text-loss" role="status">
          Favorites could not be saved in this browser.
        </p>
      )}
    </div>
  );
}
