import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ImagePlus, Plus, Sparkles, Trash2, ZoomIn } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { money, type DocumentInput, type ScreenProps } from "./books";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import { DateField } from "./DateField";
import { ImageApproval, prepareReference, type Reference } from "./InvoiceStyleGuide";
import { captureAmounts, captureDraft, type Capture } from "./purchaseCapture.ts";
import { useLineEntry } from "./useLineEntry";
import "./billing.css";
import "./purchaseCapture.css";

const blankLine = { description: "", quantity: "", rate: "", tax: "" };
const blankBill: Capture = {
  supplier: "",
  reference: "",
  date: "",
  dueDate: "",
  total: "",
  items: [blankLine],
};
type BillImage = Reference & { file: File };

export function PurchaseCapture(p: ScreenProps) {
  const [image, setImage] = useState<BillImage>();
  const [reading, setReading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [choice, choose] = useState({ provider: "", model: "" });
  const [generating, setGenerating] = useState(false);
  const [error, fail] = useState("");
  const [bill, setBill] = useState<Capture>();
  const [discard, setDiscard] = useState(false);

  async function open(file: File) {
    setReading(true);
    fail("");
    setImage(undefined);
    try {
      setImage({ ...(await prepareReference(file)), file });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Couldn’t open the image.");
    } finally {
      setReading(false);
    }
  }
  const back = () => p.go({ page: "purchases" });
  return (
    <div className="bl-root">
      <header className="bl-head">
        <button
          className="bl-link"
          disabled={p.busy || generating}
          onClick={() => (bill ? setDiscard(true) : back())}
        >
          <ArrowLeft size={14} /> Purchases
        </button>
        <h1>{bill ? "Review supplier bill" : "Capture a bill"}</h1>
        <p className="bl-hint">
          {p.books.company.name} ·{" "}
          {bill
            ? "Check every field against the image before saving."
            : "Prepare a purchase draft from one INR invoice with up to 50 lines."}
        </p>
      </header>
      {discard && (
        <Modal title="Discard this review?" close={() => setDiscard(false)}>
          <p className="mb-4">The image and your edits will be removed. No bill has been saved.</p>
          <div className="bl-row">
            <Button variant="outline" onClick={() => setDiscard(false)}>
              Keep reviewing
            </Button>
            <Button onClick={back}>Discard</Button>
          </div>
        </Modal>
      )}
      {image && bill ? (
        <Review p={p} image={image} initial={bill} />
      ) : (
        <section className="bl-form bl-guide mx-auto grid max-w-xl gap-4">
          {image && sharing ? (
            <ImageApproval
              mode="capture"
              {...{ image, choice, choose, generating, setGenerating }}
              apply={setBill}
              back={() => setSharing(false)}
            />
          ) : (
            <>
              <label className="bl-upload">
                <input
                  type="file"
                  className="sr-only"
                  accept="image/png,image/jpeg"
                  disabled={reading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void open(file);
                  }}
                />
                {image ? <img src={image.url} alt="Selected bill" /> : <ImagePlus size={26} />}
                <span>
                  {reading ? "Preparing image…" : image ? "Replace image" : "Choose a bill image"}
                </span>
                <span className="bl-hint">PNG or JPEG · Up to 12 MB</span>
              </label>
              {image && (
                <button type="button" className="bl-link" onClick={() => setImage(undefined)}>
                  Remove image
                </button>
              )}
              {error && (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              )}
              <p className="bl-hint">
                Enter the details yourself to keep the image on this device. To use AI, review the
                image and choose a provider before sharing.
              </p>
              <div className="bl-row">
                <Button variant="outline" disabled={!image} onClick={() => setBill(blankBill)}>
                  Enter manually
                </Button>
                <Button disabled={!image} onClick={() => setSharing(true)}>
                  <Sparkles /> Review & choose model
                </Button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Review({ p, image, initial }: { p: ScreenProps; image: BillImage; initial: Capture }) {
  const [bill, setBill] = useState(() => ({
    ...initial,
    items: initial.items.map((item, key) => ({ ...item, key })),
  }));
  const [zoom, setZoom] = useState(false);
  const [partyId, setParty] = useState("");
  const [mode, setMode] = useState<NonNullable<DocumentInput["taxMode"]> | "">("");
  const [error, fail] = useState("");
  // The copy prepared for sharing may be too small to check fine print.
  const showOriginal = useCallback(
    (element: HTMLImageElement | null) => {
      if (!element) return;
      const url = URL.createObjectURL(image.file);
      element.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [image.file],
  );
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const suppliers = p.books.parties.filter(
    (party) => party.role === "supplier" || party.role === "both",
  );
  function update(patch: Partial<typeof bill>) {
    fail("");
    setBill({ ...bill, ...patch });
  }
  const lines = useLineEntry(bill.items.length, () => {
    if (bill.items.length < 50)
      update({ items: [...bill.items, { ...blankLine, key: bill.items.at(-1)!.key + 1 }] });
  });
  let amounts;
  try {
    amounts = captureAmounts(bill.items, bill.total);
  } catch {
    // Incomplete fields have no reliable total.
  }
  async function save() {
    if (p.busy) return;
    try {
      const items = bill.items.map(({ key: _key, ...item }) => item);
      const invoice = captureDraft(p.books, { ...bill, items }, partyId, mode);
      const next = await p.save({ type: "saveInvoice", invoice, issue: false });
      const draft = next.invoices.findLast(
        (doc) =>
          doc.kind === "purchase" &&
          doc.status === "draft" &&
          doc.partyId === invoice.partyId &&
          doc.reference === invoice.reference &&
          doc.date === invoice.date,
      );
      p.go(draft ? { page: "compose", kind: "purchase", id: draft.id } : { page: "purchases" });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Couldn’t save the bill.");
    }
  }

  return (
    <div className="capture-review">
      <aside>
        <button className="bl-reference w-full" type="button" onClick={() => setZoom(true)}>
          <img src={image.url} alt="Supplier bill" />
          <span>
            <ZoomIn size={14} /> Inspect original bill
          </span>
        </button>
        {zoom && (
          <Modal title="Supplier bill" wide close={() => setZoom(false)}>
            <div className="scrollbar-gutter-both max-h-[68dvh] overflow-auto">
              <img
                className="mx-auto max-w-none"
                ref={showOriginal}
                alt="Full-size supplier bill"
              />
            </div>
          </Modal>
        )}
        <p className="bl-hint mt-3">
          The image is for this review only. Leaving the page clears the image and unsaved edits.
        </p>
      </aside>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset className="bl-form grid gap-4" disabled={p.busy}>
          {bill.supplier && (
            <p className="bl-hint">
              Supplier read from image · <strong dir="auto">{bill.supplier}</strong>
            </p>
          )}
          <div className="capture-fields">
            <div>
              <div className="bl-row">
                <label htmlFor="capture-party">Supplier</label>
                <button
                  type="button"
                  className="bl-link"
                  onClick={() =>
                    p.editParty(
                      undefined,
                      (party) => {
                        setParty(party.id);
                        fail("");
                      },
                      "supplier",
                    )
                  }
                >
                  <Plus size={13} /> Add contact
                </button>
              </div>
              <ControlSelect
                id="capture-party"
                value={partyId}
                disabled={p.busy}
                onChange={(e) => {
                  setParty(e.target.value);
                  fail("");
                }}
              >
                <option value="">Select supplier</option>
                {suppliers.map((party) => (
                  <option key={party.id} value={party.id}>
                    {party.name}
                    {party.taxId ? " · " + party.taxId : ""}
                  </option>
                ))}
              </ControlSelect>
            </div>
            <label>
              Supplier bill number
              <Input
                required
                maxLength={200}
                value={bill.reference}
                onChange={(e) => update({ reference: e.target.value })}
              />
            </label>
            <label>
              Bill date
              <DateField
                required
                value={bill.date}
                onChange={(e) => update({ date: e.target.value })}
              />
            </label>
            <label>
              Due date
              <DateField
                required
                value={bill.dueDate}
                min={bill.date || undefined}
                onChange={(e) => update({ dueDate: e.target.value })}
              />
            </label>
            <label>
              GST treatment
              <ControlSelect
                value={mode}
                disabled={p.busy}
                onChange={(e) => {
                  setMode(e.target.value as typeof mode);
                  fail("");
                }}
              >
                <option value="">Choose treatment</option>
                <option value="local">Intra-state · CGST + SGST</option>
                <option value="interstate">Inter-state · IGST</option>
                <option value="none">No GST</option>
              </ControlSelect>
            </label>
            <label>
              Printed total (₹)
              <Input
                required
                inputMode="decimal"
                maxLength={20}
                value={bill.total}
                onChange={(e) => update({ total: e.target.value })}
              />
            </label>
          </div>
          <div {...lines.container}>
            <h2>Bill items</h2>
            <p className="bl-hint">
              Use whole quantities and rates before tax. Link stock items in the draft editor before
              posting.
            </p>
            {bill.items.map((item, i) => (
              <div key={item.key} className="capture-line">
                {(["description", "quantity", "rate", "tax"] as const).map((key, j) => (
                  <label key={key}>
                    {["Description", "Qty", "Rate (₹)", "GST %"][j]}
                    <Input
                      required
                      data-line-description={key === "description" || undefined}
                      aria-label={"Line " + (i + 1) + " " + key}
                      value={item[key]}
                      maxLength={key === "description" ? 1000 : 20}
                      inputMode={
                        key === "description" ? "text" : key === "quantity" ? "numeric" : "decimal"
                      }
                      onChange={(e) =>
                        update({
                          items: bill.items.map((line, n) =>
                            n === i ? { ...line, [key]: e.target.value } : line,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={"Remove line " + (i + 1)}
                  disabled={bill.items.length === 1}
                  onClick={() => update({ items: bill.items.filter((_, n) => n !== i) })}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              {...lines.button}
              disabled={bill.items.length >= 50}
            >
              <Plus /> Add line
            </Button>
          </div>
          <div className="bl-summary border-t border-border pt-4" aria-live="polite">
            <div>
              <span>Subtotal</span>
              <span>{amounts ? money(amounts.subtotal) : "—"}</span>
            </div>
            <div>
              <span>GST</span>
              <span>{amounts ? money(amounts.tax) : "—"}</span>
            </div>
            <div className="bl-total">
              <strong>Calculated total</strong>
              <strong>{amounts ? money(amounts.total) : "—"}</strong>
            </div>
            {amounts && amounts.difference !== undefined && amounts.total > 0 && (
              <p className={amounts.difference === 0 ? "text-gain" : "text-destructive"}>
                {amounts.difference === 0
                  ? "Matches the printed total"
                  : money(Math.abs(amounts.difference)) +
                    (amounts.difference > 0 ? " above" : " below") +
                    " the printed total"}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="bl-row">
            <span className="bl-hint">No stock or ledger changes until posted.</span>
            <Button type="submit" disabled={p.busy}>
              Save draft
            </Button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}
