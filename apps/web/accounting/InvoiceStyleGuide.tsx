import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, ImagePlus, RefreshCw, Sparkles, ZoomIn } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import type { Template } from "./books";
import type { Provider } from "./chat";
import { modelsForStyle, refreshProviders, useAiProviders } from "./aiPreferences";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { WorkingStatus } from "./ChatActivity";
import { readCapture, type Capture } from "./purchaseCapture.ts";
import "./billing.css";

export type Style = Required<
  Pick<Template, "layout" | "accent" | "font" | "spacing" | "heading" | "rules">
>;
export type Reference = {
  url: string;
  width: number;
  height: number;
  bytes: number;
  pageNumber?: number;
};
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

type ImageApprovalProps = {
  image: Reference;
  choice: Choice;
  choose: (value: Choice) => void;
  generating: boolean;
  setGenerating: (value: boolean) => void;
  back: () => void;
} & (
  | { mode: "style"; preferences: string; apply: (style: Style) => void }
  | {
      mode: "capture";
      additionalImages?: Reference[];
      allowDraft?: boolean;
      saving?: boolean;
      apply: (capture: Capture, automatic: boolean) => Promise<void>;
    }
);

export function ImageApproval(props: ImageApprovalProps) {
  const images = [props.image, ...(props.mode === "capture" ? (props.additionalImages ?? []) : [])];
  const [selection, setSelection] = useState({ images, revision: 0 });
  if (
    selection.images.length !== images.length ||
    images.some((image, index) => image !== selection.images[index])
  ) {
    setSelection({ images, revision: selection.revision + 1 });
  }
  if (images.length > 5) {
    return (
      <>
        <p role="alert">Choose up to 5 pages to read a bill.</p>
        <Button variant="outline" onClick={props.back}>
          Back
        </Button>
      </>
    );
  }
  return <ImageApprovalReview key={selection.revision} images={images} {...props} />;
}

function ImageApprovalReview({
  images,
  choice,
  choose,
  generating,
  setGenerating,
  back,
  ...task
}: ImageApprovalProps & { images: Reference[] }) {
  const capture = task.mode === "capture";
  const [autoDraft, setAutoDraft] = useState(false);
  const multiple = images.length > 1;
  const { providers, prefs, loading, failed, warning } = useAiProviders();
  const { available, provider, model } = modelsForStyle(providers, prefs, choice);
  const [previews, setPreviews] = useState<Record<number, "ready" | "failed">>({});
  const visible = images.every((_, index) => previews[index] === "ready");
  const previewFailed = images.some((_, index) => previews[index] === "failed");
  const [permission, approve] = useState<{ provider: Provider; modelId: string }>();
  const approved =
    !!permission &&
    visible &&
    !loading &&
    permission.provider === provider &&
    permission.modelId === model?.id;
  if (permission && !approved) approve(undefined);
  const [zoom, setZoom] = useState<number>();
  const zoomedImage = zoom === undefined ? undefined : images[zoom];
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
      const attachments = images.map(({ url }) => ({
        mime: "image/jpeg",
        base64: url.slice(jpegPrefix.length),
      }));
      const response = await fetch(capture ? "/api/capture" : "/api/style", {
        method: "POST",
        headers,
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(150000)]),
        body: JSON.stringify({
          ...selected,
          approved: true,
          ...(task.mode === "style" ? { preferences: task.preferences } : {}),
          ...(multiple ? { images: attachments } : { image: attachments[0] }),
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Couldn’t read the image. Try another model.");
      if (!controller.signal.aborted) {
        if (task.mode === "capture")
          await task.apply(readCapture(result), !!task.allowDraft && autoDraft);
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
  const previewsToShare = images.map((reference, index) => {
    const page = reference.pageNumber ?? (multiple ? index + 1 : undefined);
    return (
      <button
        key={page ?? "reference"}
        className="bl-reference"
        type="button"
        onClick={() => setZoom(index)}
      >
        <img
          src={reference.url}
          alt={page === undefined ? "JPEG to share" : `Page ${page} JPEG to share`}
          onLoad={() => setPreviews((current) => ({ ...current, [index]: "ready" }))}
          onError={() => {
            approve(undefined);
            setPreviews((current) => ({ ...current, [index]: "failed" }));
          }}
        />
        <span className={multiple ? "flex-wrap justify-center" : undefined}>
          <ZoomIn size={15} /> {page === undefined ? "Inspect JPEG" : `Inspect page ${page}`} ·{" "}
          {reference.width} × {reference.height} · {Math.ceil(reference.bytes / 1024)} KB
        </span>
      </button>
    );
  });
  const zoomedPage =
    zoomedImage?.pageNumber ?? (multiple && zoom !== undefined ? zoom + 1 : undefined);
  return (
    <>
      {capture && (
        <p className="bl-hint" role="status">
          {images.length} {images.length === 1 ? "JPEG" : "JPEGs"} ·{" "}
          {Math.ceil(images.reduce((total, reference) => total + reference.bytes, 0) / 1024)} KB
          total
          {!visible && !previewFailed && " · Loading previews…"}
        </p>
      )}
      {multiple ? <div className="grid grid-cols-2 gap-2">{previewsToShare}</div> : previewsToShare}
      {zoomedImage && (
        <Modal
          title={zoomedPage === undefined ? "Image to share" : `Page ${zoomedPage} to share`}
          wide
          close={() => setZoom(undefined)}
        >
          <div className="scrollbar-gutter-both max-h-[68dvh] overflow-auto">
            <img className="mx-auto max-w-none" src={zoomedImage.url} alt="Full-size reference" />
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
            approve(undefined);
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
          {task.mode === "capture" && task.allowDraft && provider && model && (
            <label className="bl-permission">
              <input
                type="checkbox"
                checked={autoDraft}
                disabled={generating || !visible}
                onChange={(e) => setAutoDraft(e.target.checked)}
              />
              <span>
                Save a draft if supplier, GST and totals match. Check the extracted lines before
                posting.
              </span>
            </label>
          )}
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
                Allow Raven to send {multiple ? `these ${images.length} JPEGs` : "this JPEG"}
                {capture ? "" : " and my answers"} to{" "}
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
      {(previewFailed || error) && (
        <p role="alert" className="text-red-300">
          {previewFailed
            ? multiple
              ? "Couldn’t preview all selected pages. Go back to change the selection."
              : "Couldn’t preview the image. Choose another reference."
            : error}
        </p>
      )}
      {task.mode === "capture" && task.saving ? (
        <WorkingStatus step="Saving purchase draft" />
      ) : generating ? (
        <div className="bl-row">
          <WorkingStatus step={capture ? "Reading bill" : "Generating preview"} />
          <Button
            variant="outline"
            onClick={() => {
              approve(undefined);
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
          <Button
            variant="outline"
            onClick={() => {
              approve(undefined);
              back();
            }}
          >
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
  initialBrief,
  apply,
  busy,
}: {
  initialBrief: string;
  apply: (style: Style) => void;
  busy: boolean;
}) {
  const [generating, setGenerating] = useState(false);
  const [proposal, setProposal] = useState<Style>();
  const [step, setStep] = useState<"brief" | "review" | "preview">("brief");
  const [feel, setFeel] = useState("");
  const [details, setDetails] = useState(initialBrief);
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
    <fieldset className="bl-root bl-guide chat-invoice-guide" disabled={busy}>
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
            setProposal(style);
            move("preview");
          }}
        />
      )}
      {step === "preview" && proposal && (
        <>
          <article
            aria-label="Sample invoice"
            className={"bl-paper bl-" + proposal.layout}
            style={{ "--ink": proposal.accent } as CSSProperties}
            data-font={proposal.font}
            data-spacing={proposal.spacing}
            data-heading={proposal.heading}
            data-rules={proposal.rules}
          >
            <div className="bl-mast">
              <div>
                <h2>Invoice</h2>
                <span>INV-00001</span>
              </div>
              <b>Sample</b>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Consultation</td>
                  <td>2</td>
                  <td>₹5,000</td>
                </tr>
                <tr>
                  <td>Printing</td>
                  <td>10</td>
                  <td>₹1,200</td>
                </tr>
              </tbody>
            </table>
          </article>
          <p className="bl-hint">
            Apply the design to your editable invoice preview. Your logo and text stay intact.
            Choose Save style in the editor when you’re ready.
          </p>
          <div className="bl-row">
            <Button variant="outline" onClick={() => move("brief")}>
              Refine with AI
            </Button>
            <Button onClick={() => apply(proposal)}>
              Apply to preview <ArrowRight />
            </Button>
          </div>
        </>
      )}
    </fieldset>
  );
}
