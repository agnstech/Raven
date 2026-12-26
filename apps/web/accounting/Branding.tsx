import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { money, type Template } from "./books";

async function resizedLogo(file: File) {
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 5_000_000)
    throw new Error("Choose a PNG or JPEG under 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (const edge of [480, 320, 200, 108]) {
      const scale = Math.min(1, edge / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const uri = canvas.toDataURL("image/png");
      if (uri.length <= 100000) return uri;
    }
    throw new Error("This logo cannot be resized. Try a smaller image.");
  } finally {
    image.close();
  }
}

export function Logo({ template }: { template: Template }) {
  return template.logo ? (
    <img src={template.logo} className="mb-3 max-h-16 max-w-36 object-contain" alt="Company logo" />
  ) : null;
}
export function BrandingFields({
  value,
  onChange,
}: {
  value: Template;
  onChange: (next: Template) => void;
}) {
  const [error, setError] = useState("");
  return (
    <fieldset className="grid min-w-0 gap-3 border-t border-border pt-4">
      <legend className="pr-2 text-sm font-semibold">Branding & payment</legend>
      {value.logo && (
        <div className="flex items-center justify-between">
          <Logo template={value} />
          <Button size="sm" variant="outline" onClick={() => onChange({ ...value, logo: "" })}>
            Remove logo
          </Button>
        </div>
      )}
      <label>
        Company logo
        <Input
          nativeInput
          type="file"
          accept="image/jpeg,image/png"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setError("");
            try {
              const logo = await resizedLogo(file);
              onChange({ ...value, logo });
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to open this file.");
            }
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      <label>
        UPI ID for payment QR
        <Input
          nativeInput
          value={value.upiId ?? ""}
          placeholder="business@bank"
          maxLength={90}
          onChange={(e) => onChange({ ...value, upiId: e.target.value.trim() })}
        />
      </label>
      <span className="text-xs leading-5 text-muted-foreground">
        Check the payee in your UPI app before sharing. Clear the ID to hide the QR. Payments are
        recorded manually.
      </span>
      <label>
        Bank details
        <textarea
          rows={2}
          maxLength={500}
          className="block w-full rounded-lg border border-input p-2"
          value={value.bankDetails ?? ""}
          onChange={(e) => onChange({ ...value, bankDetails: e.target.value })}
        />
      </label>
      <label>
        Additional invoice text
        <textarea
          rows={2}
          maxLength={500}
          className="block w-full rounded-lg border border-input p-2"
          value={value.extra ?? ""}
          placeholder="Registration number, delivery notes or other details"
          onChange={(e) => onChange({ ...value, extra: e.target.value })}
        />
      </label>
    </fieldset>
  );
}

export function PaymentBlock({
  template,
  companyName,
  amount,
  reference,
  paymentsEnabled = true,
  sample = false,
}: {
  template: Template;
  companyName: string;
  amount: number;
  reference: string;
  paymentsEnabled?: boolean;
  sample?: boolean;
}) {
  const id = template.upiId?.trim();
  const qr = paymentsEnabled && amount > 0 && id && /^[\w.-]+@[\w.-]+$/.test(id);
  if (!qr && !template.extra && !template.bankDetails) return null;
  const params = new URLSearchParams({
    pa: id ?? "",
    pn: Array.from(companyName).slice(0, 60).join(""),
    am: (amount / 100).toFixed(2),
    cu: "INR",
    tn: "Invoice " + reference,
  });
  return (
    <div className="my-4 flex flex-wrap justify-between gap-3 border-t border-border pt-3 text-xs leading-5 [break-inside:avoid]">
      <div className="min-w-32 flex-1 whitespace-pre-line [overflow-wrap:anywhere]">
        {template.extra}
        {template.bankDetails && paymentsEnabled && (
          <div>
            <b>Bank details</b>
            <br />
            {template.bankDetails}
          </div>
        )}
      </div>
      {qr && (
        <div className="max-w-40 text-center text-[11px] leading-4 [overflow-wrap:anywhere]">
          <QRCodeSVG
            value={
              sample
                ? "Raven invoice design preview only"
                : "upi://pay?" + params.toString().replaceAll("+", "%20")
            }
            level="M"
            size={124}
            marginSize={4}
            className="mx-auto"
            title="UPI payment QR"
          />
          <strong>
            {sample ? "Sample QR · Preview only" : "Pay " + money(amount) + " by UPI"}
          </strong>
          <div>{id}</div>
        </div>
      )}
    </div>
  );
}
