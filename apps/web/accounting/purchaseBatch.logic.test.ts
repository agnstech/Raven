import { describe, expect, it } from "vite-plus/test";
import { checkPurchaseFiles } from "./purchaseBatch";

const file = (text: string, name = "bill.csv") => new File([text], name);
const check = (files: File[]) => checkPurchaseFiles(files, new AbortController().signal);

describe("local purchase batch", () => {
  it("accepts 50 different bills in selection order but rejects 51", async () => {
    const files = Array.from({ length: 50 }, (_, i) => file(String(i)));
    expect(await check(files)).toEqual(files.map((file, i) => ({ id: i + 1, file, problem: "" })));
    await expect(check([...files, file("51")])).rejects.toThrow("50");
  });
  it("identifies renamed copies without blocking different files with a shared name", async () => {
    const result = await check([file("a"), file("b"), file("a", "other.csv")]);
    expect(result.map((row) => row.problem)).toEqual(["", "", "Duplicate of file 1"]);
  });
  it("isolates invalid entries", async () => {
    const result = await check([
      file(""),
      file("a", "bill.exe"),
      file("x".repeat(2000001)),
      file("a"),
    ]);
    expect(result.map((row) => row.problem)).toEqual([
      "Empty file",
      "Unsupported file type",
      "Over 2 MB",
      "",
    ]);
  });
  it("respects cancellation", async () => {
    const controller = new AbortController();
    const work = checkPurchaseFiles([file("a")], controller.signal);
    controller.abort();
    await expect(work).rejects.toThrow();
  });
});
