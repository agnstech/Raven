import { totals, type Item } from "./books.ts";

interface Session {
  prompt: (
    text: string,
    options: { responseConstraint?: object; signal: AbortSignal },
  ) => Promise<string>;
  destroy: () => void;
}
interface BrowserModel {
  availability: () => Promise<string>;
  create: (options: {
    signal: AbortSignal;
    monitor?: (events: EventTarget) => void;
  }) => Promise<Session>;
}

export async function browserModel() {
  const model = (window as Window & { LanguageModel?: BrowserModel }).LanguageModel;
  try {
    if (!model) return;
    const state = await model.availability();
    if (["available", "downloadable", "downloading"].includes(state))
      return { model, ready: state === "available" };
  } catch {
    // Other providers remain available when this browser has no local model.
  }
  return undefined;
}
const schema = {
  type: "object",
  required: ["customer", "description", "quantity", "rate", "gst"],
  properties: {
    customer: { type: "string" },
    description: { type: "string" },
    quantity: { type: "integer" },
    rate: { type: "string" },
    gst: { type: "string" },
  },
  additionalProperties: false,
};
function hundredths(x: unknown) {
  if (typeof x !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(x))
    throw new Error("Check the rate and GST percentage.");
  const [whole, part = ""] = x.split(".");
  return Number(whole + part.padEnd(2, "0"));
}

export function validateDraft(input: unknown) {
  if (!input || typeof input !== "object") throw new Error("Invalid suggestion.");
  const { customer, description, quantity, rate, gst } = input as Record<string, unknown>;
  if (
    typeof customer !== "string" ||
    !customer.trim() ||
    customer.length > 160 ||
    typeof description !== "string" ||
    !description.trim() ||
    description.length > 1000 ||
    typeof quantity !== "number"
  )
    throw new Error("Check the customer, description and quantity.");
  const item: Item = {
    description: description.trim(),
    quantity,
    rate: hundredths(rate),
    taxBps: hundredths(gst),
  };
  const { total } = totals([item]);
  if (!total) throw new Error("Enter a positive rate.");
  return { customer: customer.trim(), item, total };
}

// An explicit offline command also works on browsers with no installed language model.
export function parseInvoice(text: string) {
  const match =
    /^(?:create (?:an? )?)?invoice\s+(.+?)\s+for\s+(\d+)\s*[x×]\s+(.+?)\s+at\s+(?:₹|INR\s*)?(\d+(?:\.\d{1,2})?)(?:\s*\+\s*(\d+(?:\.\d{1,2})?)\s*%\s*(?:GST)?)?$/i.exec(
      text.trim(),
    );
  if (!match) return;
  const [, customer, quantity, description, rate, gst] = match;
  return validateDraft({
    customer,
    quantity: Number(quantity),
    description,
    rate,
    gst: gst ?? "0",
  });
}

export async function suggestInvoice(
  model: BrowserModel,
  text: string,
  signal = AbortSignal.timeout(30000),
) {
  const session = await model.create({ signal });
  try {
    const result = await session.prompt(
      "Extract one sales invoice line from the user's text. Return the customer name, description, positive whole quantity, unit rate in INR before tax, and GST percent. Rate and GST are decimal strings without symbols or commas. Default quantity 1 and GST 0 if omitted. Do not invent a rate or party. For missing fields, multiple items or unrelated requests return an empty description. User text:\n" +
        text,
      { responseConstraint: schema, signal },
    );
    return validateDraft(JSON.parse(result));
  } finally {
    session.destroy();
  }
}
