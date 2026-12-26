import { expect, it } from "vite-plus/test";
import { checkGstinField } from "./Onboarding";

it("preserves an unchanged legacy GSTIN while allowing corrections and clearing", () => {
  const saved = "27abcpa1234f1z0";
  expect(checkGstinField(" 27ABCPA1234F1Z0 ", saved)).toMatchObject({
    kind: "legacy",
    taxId: saved,
  });
  expect(checkGstinField(saved).kind).toBe("invalid");
  expect(checkGstinField("27ABCPA1234F1Z1", saved).kind).toBe("invalid");
  expect(checkGstinField("27abcpa1234f1zf", saved)).toMatchObject({
    kind: "standard",
    taxId: "27ABCPA1234F1ZF",
  });
  expect(checkGstinField("", saved)).toMatchObject({ kind: "empty", taxId: "" });
  expect(checkGstinField("28ABCPA1234F1Z0", saved).kind).toBe("review");
});
