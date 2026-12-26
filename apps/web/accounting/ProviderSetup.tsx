import { useEffect, useRef, useState } from "react";
import { ChevronDown, MessagesSquare, RefreshCw } from "lucide-react";
import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { panel } from "./Common";
import { ProviderMark } from "./ModelMenu";
import type { Provider } from "./chat";
import { browserModel } from "./draft";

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
          refresh the models in Chat and select yours. To disconnect, remove these variables and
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
        On supported devices, choose Browser in the Chat model picker to download on-device AI. The
        download may take several GB.
      </p>
    ),
  },
} satisfies Record<Provider["kind"], { name: string; help: React.ReactNode }>;

async function loadProviders(signal: AbortSignal): Promise<Provider[]> {
  const response = await fetch("/api/providers", {
    headers: { "X-Aara": "1" },
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.ok) throw new Error();
  const items = await response.json();
  if (!Array.isArray(items) || !items.length || !items.every((p) => Array.isArray(p?.models)))
    throw new Error();
  return items;
}

function providerStatus(item: Provider | undefined, loading: boolean) {
  if (!item) return loading ? "Checking…" : "Unknown";
  const count = item.models.length;
  if (!count) return item.kind === "browser" ? item.setup : "Set up";
  if (item.kind === "compatible") return "Configured";
  return count === 1 ? "1 model" : count + " models";
}

export function ProviderSetup() {
  const [providers, setProviders] = useState<Provider[]>();
  const [browser, setBrowser] = useState<Provider>();
  const request = useRef<AbortController | null>(null);
  const loading = !providers;
  const failed = providers?.length === 0;
  const refresh = useStableCallback(() => {
    request.current?.abort();
    setProviders(undefined);
    setBrowser(undefined);
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    void browserModel().then((device) => {
      if (controller.signal.aborted) return;
      setBrowser({
        id: "browser",
        kind: "browser",
        name: "Browser",
        models: device?.ready ? [{ id: "device", name: "On-device AI" }] : [],
        setup: device ? "Download required" : "Unavailable",
      });
    });
    void loadProviders(signal).then(
      (items) => {
        if (!controller.signal.aborted) setProviders(items);
      },
      () => {
        if (!controller.signal.aborted) setProviders([]);
      },
    );
  });
  useEffect(() => {
    refresh();
    return () => request.current?.abort();
  }, [refresh]);

  return (
    <section className={panel + " grid min-w-0 gap-3 p-5 [overflow-wrap:anywhere]"}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <MessagesSquare size={17} /> AI providers
        </h2>
        <Button size="sm" variant="outline" disabled={loading} onClick={refresh}>
          <RefreshCw size={14} />
          {loading ? "Checking…" : failed ? "Retry" : "Refresh"}
        </Button>
      </header>
      <p className="text-[13px] leading-5 text-muted-foreground">
        Expand a provider for setup and models. These settings apply to all companies on this
        server. Choose a model in Chat before sharing any records.
      </p>
      {failed && (
        <p role="alert" className="text-[13px] text-destructive-foreground">
          Couldn’t load providers. Check that Raven is running and unlocked, then retry.
        </p>
      )}
      <div className="divide-y divide-border text-[13px]" aria-busy={loading}>
        {(Object.keys(guides) as Provider["kind"][]).map((kind) => {
          const guide = guides[kind];
          const matches =
            kind === "browser" ? [browser] : providers?.filter((item) => item.kind === kind);
          const entries = matches?.length ? matches : [undefined];
          return entries.map((item) => {
            const count = item?.models.length ?? 0;
            return (
              <details key={item?.id ?? kind} className="group">
                <summary className="flex cursor-pointer list-none items-center gap-2 py-3">
                  <ProviderMark kind={kind} />
                  <span className="min-w-0 flex-1 font-medium">
                    {guide.name}
                    {item?.account && (
                      <span className="block text-xs text-muted-foreground">{item.account}</span>
                    )}
                  </span>
                  <span className={count ? "text-xs text-gain" : "text-xs text-muted-foreground"}>
                    {providerStatus(item, loading)}
                  </span>
                  <ChevronDown
                    size={14}
                    className="shrink-0 text-muted-foreground group-open:rotate-180"
                  />
                </summary>
                <div className="grid gap-3 pb-4 leading-5 text-muted-foreground [&_code]:text-xs [&_code]:text-foreground">
                  {count > 0 && (
                    <ul
                      className="flex max-h-32 flex-wrap gap-1 overflow-auto"
                      aria-label={guide.name + " models"}
                    >
                      {item?.models.map((model) => (
                        <li
                          key={model.id}
                          className="rounded bg-accent px-2 py-1 text-xs text-foreground"
                        >
                          {model.name}
                        </li>
                      ))}
                    </ul>
                  )}
                  {kind === "compatible" && item?.setup && (
                    <p className="text-loss">{item.setup}</p>
                  )}
                  {guide.help}
                </div>
              </details>
            );
          });
        })}
      </div>
    </section>
  );
}
