import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ImagePlus, RefreshCw, Sparkles, ZoomIn } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import type { Template } from "./books";
import type { Provider } from "./chat";
import { modelsForStyle, refreshProviders, useAiProviders } from "./aiPreferences";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { readCapture, type Capture } from "./purchaseCapture.ts";

type Style = Required<
  Pick<Template, "layout" | "accent" | "font" | "spacing" | "heading" | "rules">
>;
export type Reference = { url: string; width: number; height: number; bytes: number };
type Choice = { provider: string; model: string };
const headers = { "Content-Type": "application/json", "X-Aara": "1" };
const jpegPrefix = "data:image/jpeg;base64,";

export async function prepareReference(file: File): Promise<Reference> {
  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const jpeg = file.type === "image/jpeg" && signature[0] === 255 && signature[1] === 216;
  const png = file.type === "image/png" && signature.join() === "137,80,78,71,13,10,26,10";
  if ((!jpeg && !png) || file.size > 12_000_000)
    throw new Error("Choose a PNG or JPEG up to 12 MB.");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Raven couldn’t open this image. Try another PNG or JPEG.");
  });
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("This device couldn’t prepare the reference.");
    for (const edge of [1800, 1440, 1100, 800, 600]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const width = (canvas.width = Math.max(1, Math.round(bitmap.width * scale)));
      const height = (canvas.height = Math.max(1, Math.round(bitmap.height * scale)));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const url = canvas.toDataURL("image/jpeg", 0.88);
      if (!url.startsWith(jpegPrefix)) break;
      const bytes = Math.floor(((url.replace(/=+$/, "").length - jpegPrefix.length) * 3) / 4);
      if (bytes > 0 && bytes <= 700 * 1024) return { url, width, height, bytes };
    }
    throw new Error("Couldn’t reduce this reference to 700 KB. Try a smaller image.");
  } finally {
    bitmap.close();
  }
}

function readStyle(value: Style): Style {
  // Only these six fields may change. Never merge a provider response into invoice details.
  const { layout, accent, font, spacing, heading, rules } = value;
  if (
    !["modern", "classic", "minimal"].includes(layout) ||
    !/^#[a-f0-9]{6}$/i.test(accent) ||
    !["serif", "sans", "mono"].includes(font) ||
    !["compact", "normal", "roomy"].includes(spacing) ||
    !["left", "right"].includes(heading) ||
    !["lines", "grid", "plain"].includes(rules)
  )
    throw new Error("Incomplete style. Try again or choose another model.");
  return { layout, accent, font, spacing, heading, rules };
}

const accountLabel = (p: Provider) => [p.name, p.account].filter(Boolean).join(" · ");

export function ImageApproval({
  image,
  choice,
  choose,
  generating,
  setGenerating,
  back,
  ...task
}: {
  image: Reference;
  choice: Choice;
  choose: (value: Choice) => void;
  generating: boolean;
  setGenerating: (value: boolean) => void;
  back: () => void;
} & (
  | { mode: "style"; preferences: string; apply: (style: Style) => void }
  | { mode: "capture"; apply: (capture: Capture) => void }
)) {
  const capture = task.mode === "capture";
  const { providers, prefs, loading, failed, warning } = useAiProviders();
  const { available, provider, model } = modelsForStyle(providers, prefs, choice);
  const [permission, approve] = useState<{ provider: Provider; modelId: string }>();
  const approved =
    !!permission &&
    !loading &&
    permission.provider === provider &&
    permission.modelId === model?.id;
  if (permission && !approved) approve(undefined);
  const [visible, setVisible] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [error, fail] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function generate() {
    if (!provider || !model || !visible || !approved || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setGenerating(true);
    approve(undefined);
    fail("");
    try {
      const selected = { provider: provider.id, model: model.id };
      choose(selected);
      const response = await fetch(capture ? "/api/capture" : "/api/style", {
        method: "POST",
        headers,
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(150000)]),
        body: JSON.stringify({
          ...selected,
          approved: true,
          ...(task.mode === "style" ? { preferences: task.preferences } : {}),
          image: { mime: "image/jpeg", base64: image.url.slice(jpegPrefix.length) },
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Couldn’t read the image. Try another model.");
      if (!controller.signal.aborted) {
        if (task.mode === "capture") task.apply(readCapture(result));
        else task.apply(readStyle(result));
      }
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof Error ? e.message : "Couldn’t read the image. Try again.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setGenerating(false);
    }
  }
  return (
    <>
      <button className="bl-reference" type="button" onClick={() => setZoom(true)}>
        <img
          src={image.url}
          alt="JPEG to share"
          onLoad={() => setVisible(true)}
          onError={() => fail("Couldn’t preview the image. Choose another reference.")}
        />
        <span>
          <ZoomIn size={15} /> Inspect JPEG · {image.width} × {image.height} ·{" "}
          {Math.ceil(image.bytes / 1024)} KB
        </span>
      </button>
      {zoom && (
        <Modal title="Image to share" wide close={() => setZoom(false)}>
          <div className="scrollbar-gutter-both max-h-[68dvh] overflow-auto">
            <img className="mx-auto max-w-none" src={image.url} alt="Full-size reference" />
          </div>
        </Modal>
      )}
      {task.mode === "style" && <p className="whitespace-pre-wrap">{task.preferences}</p>}
      <div className="bl-row">
        <strong>Provider & account</strong>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Refresh providers"
          disabled={generating || loading}
          onClick={() => {
            fail("");
            void refreshProviders();
          }}
        >
          <RefreshCw />
        </Button>
      </div>
      {warning && <p role="status">{warning}</p>}
      {loading ? (
        <p role="status">Checking available models…</p>
      ) : failed ? (
        <p role="alert">Couldn’t load providers. Check the Raven server and refresh.</p>
      ) : available.length ? (
        <>
          <ControlSelect
            aria-label="Provider and account"
            value={provider?.id ?? ""}
            disabled={generating}
            onChange={(e) => {
              approve(undefined);
              fail("");
              choose({ provider: e.target.value, model: "" });
            }}
          >
            {!provider && (
              <option disabled value="">
                Choose provider
              </option>
            )}
            {available.map((item) => (
              <option key={item.id} value={item.id}>
                {accountLabel(item)}
              </option>
            ))}
          </ControlSelect>
          <label>
            Model
            <ControlSelect
              value={model?.id ?? ""}
              disabled={generating || !provider}
              onChange={(e) => {
                if (!provider) return;
                approve(undefined);
                fail("");
                choose({ provider: provider.id, model: e.target.value });
              }}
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
          <p className="bl-hint">
            Choose a model that accepts images. All visible details will be shared. Raven won’t
            attach your books or chat history.
          </p>
          {provider && model && (
            <label className="bl-permission">
              <input
                type="checkbox"
                checked={approved}
                disabled={generating || !visible}
                onChange={(e) =>
                  approve(e.target.checked ? { provider, modelId: model.id } : undefined)
                }
              />
              <span>
                Allow Raven to send this JPEG{capture ? "" : " and my answers"} to{" "}
                <strong>
                  {accountLabel(provider)} · {model.name}
                </strong>{" "}
                once.
              </span>
            </label>
          )}
        </>
      ) : (
        <div className="grid gap-2">
          <strong>No image providers available</strong>
          <p className="bl-hint">
            In Settings → AI providers, enable Codex, Claude or Ollama and choose a profile with an
            image-capable model. Then refresh here.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {generating ? (
        <div className="bl-row">
          <span role="status">{capture ? "Reading bill…" : "Generating preview…"}</span>
          <Button
            variant="outline"
            onClick={() => {
              request.current?.abort();
              setGenerating(false);
              fail("Stopped waiting. Your request may already have reached the provider.");
            }}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <div className="bl-row">
          <Button variant="outline" onClick={back}>
            Back
          </Button>
          <Button disabled={!approved || !visible || !model} onClick={() => void generate()}>
            <Sparkles /> {capture ? "Read bill" : "Generate style"}
          </Button>
        </div>
      )}
    </>
  );
}

export function InvoiceStyleGuide({
  apply,
  generating,
  setGenerating,
  busy,
}: {
  apply: (style: Style) => void;
  generating: boolean;
  setGenerating: (value: boolean) => void;
  busy: boolean;
}) {
  const [step, setStep] = useState<"brief" | "review" | "preview">("brief");
  const [feel, setFeel] = useState("");
  const [details, setDetails] = useState("");
  const [image, setImage] = useState<Reference>();
  const [preparing, setPreparing] = useState(false);
  const [error, fail] = useState("");
  const [choice, choose] = useState<Choice>({ provider: "", model: "" });
  const title = useRef<HTMLHeadingElement>(null);
  const preferences = [
    feel.trim() && "Look and feel — " + feel.trim(),
    details.trim() && "Design details — " + details.trim(),
  ]
    .filter(Boolean)
    .join("\n");
  function move(next: typeof step) {
    setStep(next);
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: "nearest" });
  }
  async function prepare(file: File) {
    setPreparing(true);
    setImage(undefined);
    fail("");
    try {
      setImage(await prepareReference(file));
    } catch (e) {
      fail(e instanceof Error ? e.message : "Couldn’t prepare the reference.");
    } finally {
      setPreparing(false);
    }
  }
  return (
    <fieldset className="bl-guide" disabled={busy}>
      <div className="bl-row">
        <span className="flex items-center gap-2 text-xs font-semibold text-ring">
          <Sparkles size={15} /> Design with AI
        </span>
        <span className="bl-hint">
          Step {step === "brief" ? 1 : step === "review" ? 2 : 3} of 3
        </span>
      </div>
      <h2 tabIndex={-1} ref={title}>
        {step === "brief"
          ? "Describe your invoice"
          : step === "review"
            ? "Review before sharing"
            : "Review your design"}
      </h2>
      {step === "brief" && (
        <>
          <p className="bl-hint">
            Answer at least one question and add an invoice image to guide the design.
          </p>
          <label>
            How should it feel?
            <Input
              value={feel}
              maxLength={160}
              placeholder="Quiet, professional and spacious"
              onChange={(e) => setFeel(e.target.value)}
            />
          </label>
          <label>
            What should we keep or change?
            <textarea
              rows={3}
              maxLength={300}
              value={details}
              placeholder="Keep the blue headings. Use a smaller font and a grid for line items."
              onChange={(e) => setDetails(e.target.value)}
            />
          </label>
          <label className="bl-upload">
            <input
              type="file"
              className="sr-only"
              accept="image/png,image/jpeg"
              disabled={preparing}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void prepare(file);
              }}
            />
            {image ? <img src={image.url} alt="" /> : <ImagePlus size={22} />}
            <span>
              {preparing
                ? "Preparing image…"
                : image
                  ? "Replace reference"
                  : "Choose a reference image"}
            </span>
            <span className="bl-hint">PNG or JPEG · Up to 12 MB</span>
          </label>
          {image && (
            <button type="button" className="bl-link" onClick={() => setImage(undefined)}>
              Remove reference
            </button>
          )}
          {error && (
            <p role="alert" className="text-red-300">
              {error}
            </p>
          )}
          <p className="bl-hint">
            Hide sensitive details first. Your image stays on this device until you approve sharing.
          </p>
          <Button disabled={!image || !preferences} onClick={() => move("review")}>
            Review & choose model <ArrowRight />
          </Button>
        </>
      )}
      {step === "review" && image && (
        <ImageApproval
          mode="style"
          {...{ image, preferences, choice, choose, generating, setGenerating }}
          back={() => move("brief")}
          apply={(style) => {
            apply(style);
            move("preview");
          }}
        />
      )}
      {step === "preview" && (
        <>
          <p role="status" className="flex items-center gap-2">
            <Check size={16} className="text-gain" /> Style applied to the preview.
          </p>
          <p className="bl-hint">
            Check the invoice before saving. Adjust the style below or revise your answers and
            generate again.
          </p>
          <Button variant="outline" onClick={() => move("brief")}>
            Refine with AI
          </Button>
        </>
      )}
    </fieldset>
  );
}
