import { useState } from "react";
import { Check, ChevronDown, Globe, RefreshCw, Search, X } from "lucide-react";
import { OpenAI, ClaudeAI, OllamaIcon } from "~/components/Icons";
import type { Provider, Selection } from "./chat";

const symbols = {
  codex: OpenAI,
  browser: Globe,
  ollama: OllamaIcon,
  claude: ClaudeAI,
};
export function ProviderMark({ kind }: { kind: Provider["kind"] }) {
  const Icon = symbols[kind];
  return (
    <span className={"aa-provider " + kind}>
      <Icon width={15} height={15} />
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
export function ModelMenu({
  providers,
  choice,
  pick,
  close,
  refresh,
  loading,
  install,
  installing,
}: Props) {
  const [active, view] = useState(choice.provider);
  const [query, search] = useState("");
  const provider = providers.find((p) => p.id === active) ?? providers[0]!;
  const groups = providers.filter(
    (p, index) => providers.findIndex((x) => x.kind === p.kind) === index,
  );
  const family = providers.filter((p) => p.kind === provider.kind);
  const filtered = provider.models.filter((m) =>
    (m.name + " " + m.id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const choose = (id: string) => {
    view(id);
    search("");
  };
  return (
    <div className="aa-picker" role="dialog" aria-label="Choose provider and model">
      <header>
        <strong>Choose a model</strong>
        <button type="button" aria-label="Refresh providers" onClick={refresh}>
          <RefreshCw className={loading ? "animate-spin" : ""} size={14} />
        </button>
        <button type="button" aria-label="Close models" onClick={close}>
          <X size={16} />
        </button>
      </header>
      <div className="aa-families">
        {groups.map((g) => (
          <button
            type="button"
            key={g.kind}
            aria-pressed={provider.kind === g.kind}
            onClick={() =>
              choose(
                providers.find((x) => x.kind === g.kind && x.id === choice.provider)?.id ?? g.id,
              )
            }
          >
            <ProviderMark kind={g.kind} />
            {g.name}
          </button>
        ))}
      </div>
      {provider.account && (
        <label className="aa-account">
          <span>Account</span>
          <select
            aria-label="Provider account"
            value={provider.id}
            onChange={(e) => choose(e.target.value)}
          >
            {family.map((p) => (
              <option key={p.id} value={p.id}>
                {p.account}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
      )}
      {provider.models.length > 3 && (
        <label className="aa-search">
          <Search size={14} />
          <input
            aria-label="Search models"
            placeholder="Search models…"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      <div className="aa-options">
        {filtered.map((m) => (
          <button
            type="button"
            key={m.id}
            aria-pressed={choice.provider === provider.id && choice.model === m.id}
            onClick={() =>
              pick({
                provider: provider.id,
                model: m.id,
                effort: m.efforts?.includes(choice.effort) ? choice.effort : "",
              })
            }
          >
            <ProviderMark kind={provider.kind} />
            <span>{m.name}</span>
            {choice.provider === provider.id && choice.model === m.id && <Check size={15} />}
          </button>
        ))}
        {!filtered.length && <p>{provider.setup || "No matching models."}</p>}
        {provider.kind === "browser" && provider.setup?.startsWith("Download") && (
          <button type="button" disabled={installing} onClick={install}>
            {installing ? "Preparing model…" : "Download on-device AI"}
          </button>
        )}
      </div>
      <footer>
        {provider.kind === "browser"
          ? "Browser model · On device"
          : provider.kind === "ollama"
            ? "Local server · 127.0.0.1:11434"
            : provider.kind === "codex"
              ? "Uses the selected Codex subscription"
              : "Uses your Anthropic API key"}
      </footer>
    </div>
  );
}
