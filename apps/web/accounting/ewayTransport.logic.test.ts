import { expect, it, vi } from "vite-plus/test";
import { eligible, prepareTransport } from "./ewayTransport.ts";
import { indiaDate } from "./portal.ts";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

it("rolls the invoice window and default transport date over at midnight in India", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-02-28T18:29:59Z"));
    expect(indiaDate()).toBe("2026-02-28");
    const oldest = indiaDate(180);
    expect(eligible(oldest)).toBe(true);
    expect(eligible("2026-03-01")).toBe(false);
    vi.setSystemTime(new Date("2026-02-28T18:30:00Z"));
    expect(indiaDate()).toBe("2026-03-01");
    expect(eligible(oldest)).toBe(false);
    expect(eligible("2026-03-01")).toBe(true);
    const rail = form({ distance: "1", documentNo: "RR/1", documentDate: "2026-02-29" });
    expect(() => prepareTransport(rail, "2", "2026-02-28")).toThrow(/document date/i);
  } finally {
    vi.useRealTimers();
  }
});

it("normalizes road details and omits a disabled transport document, never a partial one", () => {
  const data = form({
    vehicle: "tn 01-ab 1234",
    vehicleType: "O",
    distance: "0",
    transporterId: "33aaacc1206d1zn",
    transporterName: " Example Transport ",
  });
  expect(prepareTransport(data, "1", indiaDate())).toEqual({
    mode: "1",
    vehicle: "TN01AB1234",
    vehicleType: "O",
    distance: 0,
    transporterId: "33AAACC1206D1ZN",
    transporterName: "Example Transport",
  });
  data.set("documentNo", "");
  data.set("documentDate", "");
  expect(() => prepareTransport(data, "1", indiaDate())).toThrow(/number and date/i);
  data.set("documentDate", indiaDate());
  expect(() => prepareTransport(data, "1", indiaDate())).toThrow(/number and date/i);
});

it("rejects invalid or missing distance instead of implicitly requesting automatic distance", () => {
  const data = form({ vehicle: "TN01AB1234" });
  expect(() => prepareTransport(data, "1", indiaDate())).toThrow(/distance/i);
  for (const distance of ["", "-1", "1.5", "4001"]) {
    data.set("distance", distance);
    expect(() => prepareTransport(data, "1", indiaDate())).toThrow(/distance/i);
  }
});

it("requires dated transport documents for non-road modes and rejects stale vehicle fields", () => {
  const invoiceDate = indiaDate(1);
  const data = form({ distance: "4000" });
  expect(() => prepareTransport(data, "3", invoiceDate)).toThrow(/number and date/i);
  data.set("documentNo", "BL-1/5");
  for (const date of [indiaDate(2), indiaDate(-1)]) {
    data.set("documentDate", date);
    expect(() => prepareTransport(data, "4", invoiceDate)).toThrow(/document date/i);
  }
  data.set("documentDate", invoiceDate);
  expect(prepareTransport(data, "4", invoiceDate)).toEqual({
    mode: "4",
    documentNo: "BL-1/5",
    documentDate: invoiceDate,
    distance: 4000,
  });
  data.set("vehicle", "TN01AB1234");
  expect(() => prepareTransport(data, "4", invoiceDate)).toThrow(/road transport/i);
});
