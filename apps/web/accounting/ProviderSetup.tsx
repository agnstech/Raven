import { useState } from "react";
import { ChevronDown, MessagesSquare, RefreshCw } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Modal, panel, useConfirmation } from "./Common";
import { ProviderMark } from "./ModelMenu";
import { ControlSelect } from "./ControlSelect";
import type { Provider } from "./chat";
import {
  effortName,
  kinds,
  modelsForChat,
  refreshProviders,
  resolveModel,
  savePreferences,
  useAiProviders,
} from "./aiPreferences";

const guides = {
  compatible: {
    name: "OpenAI-compatible",
    help: (
      <>
        <p>
          Choose a trusted service that supports Chat Completions. Set these variables in the
          environment you use to start the Raven server.
        </p>
        <dl className="grid gap-2 rounded-lg bg-quiet p-3">
          <div>
            <dt>
              <code>RAVEN_AI_BASE_URL</code>
            </dt>
            <dd>
              Use the API root, such as <code>https://api.openai.com/v1</code>. Raven adds
              <code> /chat/completions</code>. HTTP works only on loopback, such as
              <code> http://127.0.0.1:1234/v1</code>.
            </dd>
          </div>
          <div>
            <dt>
              <code>RAVEN_AI_API_KEY</code>
            </dt>
            <dd>
              Use the provider’s key without the Bearer prefix. If your local server ignores keys,
              enter a unique placeholder. Never paste keys into chat.
            </dd>
          </div>
          <div>
            <dt>
              <code>RAVEN_AI_MODELS</code>
            </dt>
            <dd>
              Separate model IDs with commas, as in <code>team/chat,team/fast</code>. Everyone using
              this server can see these IDs.
            </dd>
          </div>
        </dl>
        <p>
          Stop Raven with Ctrl+C in its console. Restart it from the configured environment, then
          refresh this list and select your model. To disconnect, remove these variables and
          restart.
        </p>
        <p>
          Raven treats this as a cloud connection even on loopback. Only text is supported. Refresh
          checks the configuration without contacting the endpoint. To test access, start a new chat
          and send a message without company data.
        </p>
      </>
    ),
  },
  codex: {
    name: "Codex",
    help: (
      <p>
        Install the Codex CLI on this PC and run <code>codex login</code> in a terminal. Restart
        Raven after installation. To check the signed-in account, run{" "}
        <code>codex login status</code>.
      </p>
    ),
  },
  claude: {
    name: "Claude",
    help: (
      <p>
        Set <code>ANTHROPIC_API_KEY</code> in the Raven server environment and restart Raven.
        Refresh to list models from Anthropic. If none appear, check the API key and network.
      </p>
    ),
  },
  ollama: {
    name: "Ollama",
    help: (
      <p>
        Start Ollama on this PC. Run <code>ollama pull &lt;model&gt;</code> with a local model name,
        then refresh. Use <code>ollama list</code> to check installed models.
      </p>
    ),
  },
  browser: {
    name: "Browser",
    help: (
      <p>
        On supported devices, download the browser model to chat on this PC. The download may take
        several GB.
      </p>
    ),
  },
} satisfies Record<Provider["kind"], { name: string; help: React.ReactNode }>;

export function ProviderSetup() {
  const { providers, device, loading, failed, prefs, warning } = useAiProviders();
  const { visible, choice } = modelsForChat(providers, prefs);
  const { provider, model, choice: current } = resolveModel(visible, choice);
  const { request, dialog } = useConfirmation();
  const [expanded, setExpanded] = useState<keyof typeof guides>();
  const [help, setHelp] = useState<keyof typeof guides>();
  const [installing, setInstalling] = useState(false);
  const [notice, setNotice] = useState("");
  function choose(account: Provider, modelId = account.models[0]!.id, effort = "") {
    savePreferences({
      ...prefs,
      profiles: { ...prefs.profiles, [account.kind]: account.id },
      defaultChoice: { provider: account.id, model: modelId, effort },
    });
  }
  function selectProfile(account: Provider) {
    if (provider?.kind === account.kind || prefs.profiles[account.kind] === choice.provider) {
      const match = account.models.find((m) => m.id === choice.model);
      choose(account, match?.id, match?.efforts?.includes(choice.effort) ? choice.effort : "");
    } else {
      savePreferences({ ...prefs, profiles: { ...prefs.profiles, [account.kind]: account.id } });
    }
  }
  async function install() {
    if (!device || installing) return;
    setInstalling(true);
    setNotice("Preparing download…");
    try {
      const session = await device.model.create({
        signal: AbortSignal.timeout(900000),
        monitor(events) {
          events.addEventListener("downloadprogress", (e) =>
            setNotice("Downloading " + Math.round((e as ProgressEvent).loaded * 100) + "%"),
          );
        },
      });
      session.destroy();
      setNotice("");
      await refreshProviders();
    } catch {
      setNotice("Download failed. Check storage and connection.");
    } finally {
      setInstalling(false);
    }
  }
  return (
    <section className={panel + " rs-providers grid min-w-0 gap-3 p-4 [overflow-wrap:anywhere]"}>
      {dialog}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <MessagesSquare size={17} /> Chat defaults
        </h2>
        <Button
          size="sm"
          variant="outline"
          disabled={loading || installing}
          onClick={() => void refreshProviders()}
        >
          <RefreshCw size={14} />
          {loading ? "Checking…" : failed ? "Retry" : "Refresh"}
        </Button>
      </header>
      <p className="text-[13px] leading-5 text-muted-foreground">
        For new chats across all companies in this browser.
      </p>
      {warning && (
        <p role="status" className="text-xs text-loss">
          {warning}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-[13px] text-destructive-foreground">
          Couldn’t load providers. Check that Raven is running and unlocked, then retry.
        </p>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3 text-xs">
        <label className="grid min-w-0 gap-2">
          Default provider
          <ControlSelect
            aria-label="Default provider"
            value={provider?.id ?? ""}
            disabled={!visible.length || loading}
            onChange={(e) => {
              const next = visible.find((p) => p.id === e.target.value);
              if (next) choose(next);
            }}
          >
            {!provider && (
              <option disabled value="">
                {loading ? "Checking…" : "Choose provider"}
              </option>
            )}
            {visible.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </ControlSelect>
        </label>
        <label className="grid min-w-0 gap-2">
          Default model
          <ControlSelect
            aria-label="Default model"
            value={model?.id ?? ""}
            disabled={!provider || loading}
            onChange={(e) => provider && choose(provider, e.target.value)}
          >
            {!model && (
              <option disabled value="">
                Choose model
              </option>
            )}
            {provider?.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </ControlSelect>
        </label>
        <label className="grid min-w-0 gap-2">
          Reasoning
          <ControlSelect
            aria-label="Default reasoning"
            value={current.effort}
            disabled={!model?.efforts?.length || loading}
            onChange={(e) => {
              if (provider)
                savePreferences({
                  ...prefs,
                  profiles: { ...prefs.profiles, [provider.kind]: provider.id },
                  defaultChoice: { ...choice, effort: e.target.value },
                });
            }}
          >
            {["", ...(model?.efforts ?? [])].map((level) => (
              <option key={level} value={level}>
                {effortName(level)}
              </option>
            ))}
          </ControlSelect>
        </label>
      </div>
      {!loading && !model && (
        <p role="status" className="text-xs text-loss">
          {!visible.length
            ? "Show or set up a provider below to use AI chat."
            : "Your default is unavailable. Select a provider and model to continue."}
        </p>
      )}
      <div className="divide-y divide-border text-[13px]" aria-busy={loading}>
        {kinds.map((kind) => {
          const guide = guides[kind];
          const group = providers.filter((p) => p.kind === kind);
          const accounts = group.filter((p) => p.models.length);
          const id = prefs.profiles[kind];
          const active = id ? accounts.find((p) => p.id === id) : accounts[0];
          const hidden = prefs.hidden.includes(kind);
          const count = active?.models.length ?? 0;
          return (
            <div key={kind}>
              <button
                type="button"
                className="rs-provider"
                aria-expanded={expanded === kind}
                onClick={() => setExpanded(expanded === kind ? undefined : kind)}
              >
                <ProviderMark kind={kind} />
                <span className="min-w-0 flex-1 font-medium">
                  {guide.name}
                  {active?.account && (
                    <span className="block text-xs text-muted-foreground">{active.account}</span>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {hidden
                    ? "Hidden"
                    : loading
                      ? "Checking…"
                      : !active && id
                        ? "Unavailable"
                        : accounts.length > 1
                          ? accounts.length + " profiles"
                          : count
                            ? count === 1
                              ? "1 model"
                              : count + " models"
                            : kind === "browser"
                              ? group[0]?.setup
                              : "Set up"}
                </span>
                <ChevronDown size={14} className="shrink-0 text-muted-foreground" />
              </button>
              {expanded === kind && (
                <div className="grid gap-3 px-3 pb-3 leading-5 text-muted-foreground [&_code]:text-xs [&_code]:text-foreground">
                  <label className="flex cursor-pointer items-center gap-2 text-foreground">
                    <input
                      type="checkbox"
                      aria-label={"Show " + guide.name + " in chat"}
                      checked={!hidden}
                      onChange={() =>
                        savePreferences({
                          ...prefs,
                          hidden: hidden
                            ? prefs.hidden.filter((x) => x !== kind)
                            : [...prefs.hidden, kind],
                        })
                      }
                    />
                    Show in chat
                  </label>
                  {(accounts.length > 1 || (id && !active && accounts.length > 0)) && (
                    <label className="grid min-w-0 gap-1.5">
                      Active profile
                      <ControlSelect
                        aria-label={guide.name + " profile"}
                        value={id && active ? active.id : ""}
                        disabled={loading}
                        onChange={(e) => {
                          const next = accounts.find((p) => p.id === e.target.value);
                          if (next) selectProfile(next);
                        }}
                      >
                        {(!id || !active) && (
                          <option value="" disabled>
                            {active
                              ? "Automatic · " + (active.account ?? active.name)
                              : "Choose profile"}
                          </option>
                        )}
                        {accounts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.account ?? p.name}
                          </option>
                        ))}
                      </ControlSelect>
                    </label>
                  )}
                  {kind === "browser" && device && !device.ready && (
                    <div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={installing || loading}
                        onClick={() =>
                          request({
                            title: "Download on-device AI?",
                            description:
                              "Your browser may download several GB of model data to this device.",
                            action: "Download model",
                            onConfirm: install,
                          })
                        }
                      >
                        Download on-device AI
                      </Button>
                      {notice && <p role="status">{notice}</p>}
                    </div>
                  )}
                  {kind === "compatible" && group[0]?.setup && <p>{group[0].setup}</p>}
                  <Button
                    variant="outline"
                    size="sm"
                    className="justify-self-start"
                    onClick={() => setHelp(kind)}
                  >
                    Advanced setup
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        Hiding a provider keeps its connection and credentials intact.
      </p>
      {help && (
        <Modal title={guides[help].name + " setup"} close={() => setHelp(undefined)} wide>
          <div className="grid gap-3 text-[13px] leading-5 [overflow-wrap:anywhere]">
            {guides[help].help}
          </div>
        </Modal>
      )}
    </section>
  );
}
