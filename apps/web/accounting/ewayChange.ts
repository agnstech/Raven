export const operations = {
  "update-vehicle": "Update road vehicle",
  "update-transporter": "Change transporter",
  "extend-validity": "Extend validity",
  consolidated: "Consolidate road bills",
};
export type Operation = keyof typeof operations;
export function changeRequest(op: Operation, number: string, input: Record<string, unknown>) {
  function field(name: string, pattern: RegExp) {
    const v = input[name];
    if (typeof v !== "string" || !pattern.test(v.trim()))
      throw new Error("Check " + name.replaceAll("_", " ") + ".");
    return v.trim();
  }
  if (!/^\d{12}$/.test(number)) throw new Error("Check the bill number.");
  const bill = { ewaybill_no: number };
  if (op === "update-transporter")
    return { ...bill, transporter_id: field("transporter_id", /^[A-Z0-9]{15}$/) };
  const location = {
    from_place: field("from_place", /^.{3,50}$/),
    from_state: Number(field("from_state", /^(?:0?[1-9]|[12]\d|3[0-8]|97)$/)),
  };
  const vehicle = () => field("vehicle_no", /^[A-Z0-9]{4,15}$/);
  if (op === "update-vehicle")
    return {
      ...bill,
      ...location,
      trans_mode: "1",
      vehicle_no: vehicle(),
      reason_code: field("reason_code", /^[1-4]$/),
      reason_remark: field("reason_remark", /^.{1,50}$/),
    };
  if (op === "extend-validity") {
    const consignment_status = field("consignment_status", /^[MT]$/);
    return {
      ...bill,
      ...location,
      from_pincode: Number(field("from_pincode", /^[1-9]\d{5}$/)),
      remaining_distance: Number(field("remaining_distance", /^[1-9]\d{0,3}$/)),
      extension_reason_code: Number(field("extension_reason_code", /^(1|2|4|5|99)$/)),
      extension_remark: field("extension_remark", /^.{3,50}$/),
      consignment_status,
      ...(consignment_status === "M"
        ? { vehicle_no: vehicle() }
        : { transit_type: field("transit_type", /^[RWO]$/) }),
    };
  }
  if (op !== "consolidated") throw new Error("Unknown operation.");
  const numbers = [
    number,
    ...field("other_bills", /^\d{12}(?:,\s*\d{12}){0,48}$/).split(/,\s*/),
  ].sort();
  if (new Set(numbers).size !== numbers.length) throw new Error("Remove duplicate bills.");
  return { ...location, trans_mode: "1", vehicle_no: vehicle(), ewaybill_nos: numbers };
}
