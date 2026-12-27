import { totals, type Invoice } from "./books.ts";
import { gstStateCode } from "./gstin.ts";
import { portalChecks } from "./portalReview.ts";

export function irnChecks(i: Invoice, seller: string) {
  const errors = portalChecks(i);
  if (i.kind !== "sale" || i.status !== "issued") errors.push("Select an issued sale.");
  if (i.company.taxId !== seller) errors.push("The issuing GSTIN differs from this company.");
  if (i.taxMode !== "local" && i.taxMode !== "interstate")
    errors.push("Select a taxable domestic invoice.");
  if (i.shipTo?.trim() && i.shipTo.trim() !== i.party.address.trim())
    errors.push("Use the portal for a separate shipping address.");
  if (
    i.items.length > 1000 ||
    i.items.some(
      (x) =>
        !x.description.trim() ||
        x.description.length > 300 ||
        x.quantity > 999999999 ||
        x.rate * x.quantity > 99999999999999,
    )
  )
    errors.push("Check line descriptions, quantities and amounts against INV-01 limits.");
  for (const d of [i.company, i.party]) {
    if (
      d.name.trim().length < 3 ||
      d.name.trim().length > 100 ||
      d.address.trim().length > 100 ||
      (d.address.match(/\b[1-9]\d{2}[ -]?\d{3}\b/g)?.length ?? 0) !== 1
    )
      errors.push(
        "Use a legal name (3–100 characters) and address with one PIN (up to 100 characters).",
      );
  }
  return errors;
}

export function prepareIrn(i: Invoice, seller: string, sellerCity: string, buyerCity: string) {
  const errors = irnChecks(i, seller);
  if (errors.length) throw new Error(errors[0]);
  function party(d: Invoice["company"] | Invoice["party"], city: string) {
    const Loc = city.trim();
    if (Loc.length < 3 || Loc.length > 50 || /\p{Cc}/u.test(Loc))
      throw new Error("Enter both localities (3–50 characters each).");
    const Gstin = d.taxId.trim().toUpperCase();
    return {
      Gstin,
      LglNm: d.name.trim(),
      Addr1: d.address.trim().replace(/\s+/g, " "),
      Loc,
      Pin: Number(d.address.match(/\b[1-9]\d{2}[ -]?\d{3}\b/)![0].replace(/\D/g, "")),
      Stcd: Gstin.slice(0, 2),
    };
  }
  const SellerDtls = party(i.company, sellerCity);
  const local = i.taxMode === "local";
  let running = 0;
  const ItemList = i.items.map((x, index) => {
    const { subtotal, tax, total } = totals([x]);
    // Allocate odd paise cumulatively to match the invoice-level CGST split.
    const cgst = local ? Math.floor((running + tax) / 2) - Math.floor(running / 2) : 0;
    running += tax;
    const HsnCd = x.hsn!.trim();
    const service = HsnCd.startsWith("99");
    return {
      SlNo: String(index + 1),
      PrdDesc: x.description.trim(),
      IsServc: service ? "Y" : "N",
      HsnCd,
      Qty: x.quantity,
      ...(!service && { Unit: x.unit!.trim().toUpperCase() }),
      UnitPrice: x.rate / 100,
      TotAmt: subtotal / 100,
      AssAmt: subtotal / 100,
      GstRt: x.taxBps / 100,
      CgstAmt: cgst / 100,
      SgstAmt: local ? (tax - cgst) / 100 : 0,
      IgstAmt: local ? 0 : tax / 100,
      TotItemVal: total / 100,
    };
  });
  return {
    gstin: SellerDtls.Gstin,
    payload: {
      Version: "1.1",
      TranDtls: { TaxSch: "GST", SupTyp: "B2B", RegRev: "N", IgstOnIntra: "N" },
      DocDtls: { Typ: "INV", No: i.number, Dt: i.date.split("-").reverse().join("/") },
      SellerDtls,
      BuyerDtls: { ...party(i.party, buyerCity), Pos: gstStateCode(i.placeOfSupply ?? "") },
      ItemList,
      ValDtls: {
        AssVal: i.subtotal / 100,
        CgstVal: local ? Math.floor(i.tax / 2) / 100 : 0,
        SgstVal: local ? Math.ceil(i.tax / 2) / 100 : 0,
        IgstVal: local ? 0 : i.tax / 100,
        TotInvVal: i.total / 100,
      },
    },
  };
}
