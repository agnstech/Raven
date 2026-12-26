import { expect, it } from "vite-plus/test";
import { parseDateEntry } from "./DateField";

const payment = (text: string) => parseDateEntry(text, false, "2024-02-01", "2024-03-01");

it("preserves day and month boundaries when entering a payment date one key at a time", () => {
  let text = "";
  for (const digit of "1/2/2024") text = payment(text + digit).text;
  expect(payment(text)).toEqual({ text: "01-02-2024", value: "2024-02-01" });
  expect(payment("29022024").value).toBe("2024-02-29");
  expect(payment("2024-03-01").value).toBe("2024-03-01");
});

it("does not reinterpret malformed or out-of-range payment dates as valid postings", () => {
  for (const invalid of ["2/9022024", "31/02/2024", "02-03-2024", "1/2/"]) {
    expect(payment(invalid).value).toBeUndefined();
  }
  expect(payment("").value).toBe("");
});

it("parses only complete reporting months", () => {
  const month = (text: string) => parseDateEntry(text, true, "2024-01", "2024-12").value;
  expect(month("2/2024")).toBe("2024-02");
  expect(month("2024-12")).toBe("2024-12");
  expect(month("022024")).toBe("2024-02");
  expect(month("0/22024")).toBeUndefined();
});
