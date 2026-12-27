import { expect, it } from "vite-plus/test";
import { validateAddresses, validateMovementDistance } from "./ewayAddress.ts";

const address = { address1: "42 Main Road", location: "New Delhi", pin: "110001", state: "07" };
const buyer = "11 Pine Road, Delhi 110002";
const delivery = "42 Main Road, New Delhi 110001";

it("requires a single delivery choice when the invoice has a separate ship-to address", () => {
  expect(validateAddresses({}, " " + buyer, buyer)).toEqual({});
  expect(() => validateAddresses({}, delivery, buyer)).toThrow(/ship-to/i);
  expect(() => validateAddresses({ shipToOnIrn: "true" }, delivery, buyer)).toThrow(/IRN/);
  expect(() => validateAddresses({ shipToOnIrn: true }, undefined, buyer)).toThrow(/ship-to/i);
  expect(() => validateAddresses({ shipTo: address, shipToOnIrn: true }, delivery, buyer)).toThrow(
    /choose one/i,
  );
  expect(validateAddresses({ shipToOnIrn: true }, delivery, buyer)).toEqual({ shipToOnIrn: true });
  expect(validateAddresses({ shipTo: address, shipToOnIrn: false }, delivery, buyer)).toEqual({
    shipTo: address,
  });
});

it("keeps dispatch and delivery fields separate and omits unrelated request data", () => {
  const request = {
    username: "example",
    dispatchFrom: { ...address, name: " Depot Ltd ", address1: "A1", address2: "  " },
    shipTo: { ...address, address2: "  Second floor ", name: "Extra", extra: "unused" },
  };
  expect(validateAddresses(request, undefined, buyer)).toEqual({
    dispatchFrom: { ...address, name: "Depot Ltd", address1: "A1" },
    shipTo: { ...address, address2: "Second floor" },
  });
  expect(() => validateAddresses({ dispatchFrom: address }, undefined, buyer)).toThrow(/name/i);
});

it("rejects invalid domestic details before a live request can start", () => {
  const otherTerritory = { ...address, pin: "999999", state: "97" };
  expect(validateAddresses({ shipTo: otherTerritory }, delivery, buyer)).toEqual({
    shipTo: otherTerritory,
  });
  for (const shipTo of [
    null,
    [],
    { ...address, pin: 110001 },
    { ...address, pin: "000000" },
    { ...address, pin: "999999" },
    { ...address, state: "7" },
    { ...address, state: "25" },
    { ...address, state: "99" },
    { ...address, address1: "A1" },
    { ...address, address2: "Block\nA" },
    { ...address, location: "A".repeat(101) },
  ]) {
    expect(() => validateAddresses({ shipTo }, delivery, buyer)).toThrow(/ship-to/i);
  }
});

it("requires a manual distance up to 100 km for an explicit same-PIN route", () => {
  const route = { dispatchFrom: { ...address, name: "Depot" }, shipTo: address };
  expect(() => validateMovementDistance(route, 0)).toThrow(/same PIN/);
  expect(() => validateMovementDistance(route, 101)).toThrow(/same PIN/);
  expect(() => validateMovementDistance(route, 100)).not.toThrow();
  expect(() => validateMovementDistance({ shipTo: address }, 0)).not.toThrow();
});
