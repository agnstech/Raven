import { describe, expect, it } from "vite-plus/test";
import { gstStateCode, inspectGstin } from "./gstin.ts";

describe("inspectGstin", () => {
  it("keeps a missing registration distinct from malformed input", () => {
    const unknown = { stateCode: "", state: "", pan: "" };
    expect(inspectGstin("  ")).toEqual({ ...unknown, kind: "empty", message: "" });
    for (const raw of [
      "29AAAAA0300L1Z",
      "29AAAAA 0300L1Z8",
      "KAACGPI2251K1ZJ",
      "29AAAAA0300L1Z!",
    ]) {
      expect(inspectGstin(raw)).toMatchObject({ ...unknown, kind: "invalid" });
    }
  });

  it("checks the numeric and alphabetic check characters in the NIC e-way bill sample", () => {
    // https://docs.ewaybillgst.gov.in/apidocs/version1.01/generate-eway-bill.html
    for (const raw of ["29ACGPI2251K1ZJ", "29AAAAA0300L1Z8"]) {
      expect(inspectGstin(" " + raw.toLowerCase() + " ")).toEqual({
        kind: "standard",
        stateCode: "29",
        state: "Karnataka",
        pan: raw.slice(2, 12),
        message: expect.stringMatching(/offline/i),
      });
    }
  });

  it("accepts later registration sequences, leading zeroes and current territories", () => {
    for (const id of ["07ABCCE1234FAZV", "38ABCCE1234FZZ1", "97ABCCE1234F9ZN"]) {
      const result = inspectGstin(id);
      expect(result.kind).toBe("standard");
      expect(gstStateCode(result.state)).toBe(id.slice(0, 2));
    }
  });

  it("rejects structural errors even when the checksum passes", () => {
    expect(inspectGstin("55AAAAA0300L1ZD")).toMatchObject({
      kind: "invalid",
      stateCode: "",
      state: "",
    });
    expect(inspectGstin("29A1AAA0300L1ZQ")).toMatchObject({ kind: "invalid", pan: "" });
    expect(inspectGstin("29AAAAA0300L0Z9").kind).toBe("invalid");
  });

  it("flags a mistyped check character without proposing a replacement", () => {
    const result = inspectGstin("29ACGPI2251K1Z0");
    expect(result.kind).toBe("invalid");
    expect(result.message).toMatch(/checksum/i);
    expect(result.message).not.toMatch(/29ACGPI2251K1Z|\bJ\b/i);
  });

  it("leaves special registrations and historical codes for separate review", () => {
    for (const id of ["29ABCD12345E1D2", "071712345678UIN", "992412345678NFT"]) {
      expect(inspectGstin(id)).toMatchObject({ kind: "review", pan: "" });
    }
    expect(inspectGstin("29AAAAA0300L1SM")).toMatchObject({ kind: "review", pan: "AAAAA0300L" });
    for (const code of ["25", "28"]) {
      expect(inspectGstin(code + "ACGPI2251K1ZJ")).toMatchObject({
        kind: "review",
        stateCode: code,
        message: expect.stringMatching(/historical/i),
      });
    }
  });
});

describe("gstStateCode", () => {
  it("matches whole names, aliases and code labels", () => {
    for (const [place, code] of [
      [" 09 ", "09"],
      ["Jammu & Kashmir", "01"],
      ["05 - Uttaranchal", "05"],
      ["(07) NCT of Delhi", "07"],
      ["orissa", "21"],
      ["26-Dadra & Nagar Haveli and Daman & Diu", "26"],
      ["27 Maharashtra", "27"],
      ["29: KA", "29"],
      ["Tamilnadu (33)", "33"],
      ["Pondicherry", "34"],
      ["Andaman & Nicobar", "35"],
      ["T.S.", "36"],
      ["Andhra Pradesh (New)", "37"],
    ] as const) {
      expect(gstStateCode(place)).toBe(code);
    }
  });

  it("does not guess from inconsistent, ambiguous, historical or unrecognized labels", () => {
    for (const place of [
      "",
      "7 Delhi",
      "270001",
      "27 Karnataka",
      "Maharashtra (29)",
      "27 - Unknown",
      "27 / 29",
      "Maharashtra, Goa",
      "Delhi NCR",
      "25 Daman and Diu",
      "28 Andhra Pradesh",
      "55",
      "29ACGPI2251K1ZJ",
    ]) {
      expect(gstStateCode(place)).toBe("");
    }
  });
});
