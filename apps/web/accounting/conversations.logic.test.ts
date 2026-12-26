import { expect, it } from "vite-plus/test";
import { promptFor, type Thread, type Turn } from "./conversations";

it("limits follow-ups to the same account, revision and invoice, including legacy history", () => {
  const previous: Turn = {
    id: "turn",
    question: "Any outstanding balance?",
    answer: { text: "Allowed", links: [] },
    scope: "document",
    documentId: "invoice-1",
    provider: "account-1",
    via: "Prior model",
    revision: 10,
  };
  const excluded: Partial<Turn>[] = [
    { provider: "account-2" },
    { scope: "open" },
    { revision: 9 },
    { documentId: "invoice-2" },
    { attachment: "private.csv" },
    { error: true },
    { invoiceMode: true },
    {
      answer: {
        text: "Private",
        links: [{ label: "Edit", route: { page: "compose", kind: "sale" } }],
      },
    },
  ];
  const legacy = { ...previous, question: "Private" };
  delete legacy.documentId;
  const thread: Thread = {
    id: "thread",
    title: "Invoice",
    choice: { provider: previous.provider, model: "new-model", effort: "" },
    turns: [
      previous,
      legacy,
      ...excluded.map((override) => ({ ...previous, question: "Private", ...override })),
    ],
  };
  const prompt = promptFor(thread, "Now?", 10, "document", "Current", "invoice-1");
  expect(prompt).toContain("Allowed");
  expect(prompt).not.toContain("Private");
  expect(promptFor(thread, "Now?", 10, "document", "")).toBe("Question\nNow?");
});
