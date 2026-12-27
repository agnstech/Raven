// Current domestic codes from https://docs.ewaybillgst.gov.in/apidocs/state-code.html
// The first name is the display name. The others are accepted on place-of-supply entries.
const states: Record<string, [string, ...string[]]> = {
  "01": ["Jammu and Kashmir", "J&K", "JK"],
  "02": ["Himachal Pradesh", "HP"],
  "03": ["Punjab", "PB"],
  "04": ["Chandigarh", "CH"],
  "05": ["Uttarakhand", "Uttaranchal", "UK", "UA"],
  "06": ["Haryana", "HR"],
  "07": [
    "Delhi",
    "New Delhi",
    "NCT of Delhi",
    "Delhi NCT",
    "NCT Delhi",
    "National Capital Territory of Delhi",
    "DL",
  ],
  "08": ["Rajasthan", "RJ"],
  "09": ["Uttar Pradesh", "UP"],
  "10": ["Bihar", "BR"],
  "11": ["Sikkim", "SK"],
  "12": ["Arunachal Pradesh", "AR"],
  "13": ["Nagaland", "NL"],
  "14": ["Manipur", "MN"],
  "15": ["Mizoram", "MZ"],
  "16": ["Tripura", "TR"],
  "17": ["Meghalaya", "ML"],
  "18": ["Assam", "AS"],
  "19": ["West Bengal", "WB"],
  "20": ["Jharkhand", "JH"],
  "21": ["Odisha", "Orissa", "OD", "OR"],
  "22": ["Chhattisgarh", "Chattisgarh", "CG", "CT"],
  "23": ["Madhya Pradesh", "MP"],
  "24": ["Gujarat", "GJ"],
  "26": [
    "Dadra and Nagar Haveli and Daman and Diu",
    "Dadra and Nagar Haveli",
    "Daman and Diu",
    "DNH and DD",
    "DNH",
    "DN",
  ],
  "27": ["Maharashtra", "MH"],
  "29": ["Karnataka", "KA"],
  "30": ["Goa", "GA"],
  "31": ["Lakshadweep", "LD"],
  "32": ["Kerala", "KL"],
  "33": ["Tamil Nadu", "TN"],
  "34": ["Puducherry", "Pondicherry", "PY"],
  "35": ["Andaman and Nicobar Islands", "Andaman and Nicobar", "A&N Islands", "A&N", "AN"],
  "36": ["Telangana", "Telengana", "TS", "TG"],
  "37": ["Andhra Pradesh", "Andhra Pradesh New", "AP", "AD"],
  "38": ["Ladakh", "LA"],
  "97": ["Other Territory", "Other Territories"],
};

export const gstStates = Object.entries(states).map(([code, [name]]) => ({ code, name }));

function stateKey(name: string) {
  return name
    .toLowerCase()
    .replaceAll("&", "and")
    .replace(/[.\s-]/g, "");
}

const codesByName = new Map<string, string>();
for (const [code, names] of Object.entries(states)) {
  for (const name of names) codesByName.set(stateKey(name), code);
}

export function gstStateCode(place: string): string {
  const value = place.replace(/[()]/g, " ").trim();
  if (/^\d{2}$/.test(value)) return states[value] ? value : "";
  const prefix = /^(\d{2})[\s,:.–—-]+/.exec(value);
  const suffix = /[\s,:–—-](\d{2})$/.exec(value);
  const name = prefix ? value.slice(prefix[0].length) : value.slice(0, suffix?.index);
  const code = prefix?.[1] ?? suffix?.[1];
  const resolved = codesByName.get(stateKey(name));
  return resolved && (!code || code === resolved) ? resolved : "";
}

type GstinInspection = {
  kind: "empty" | "standard" | "review" | "invalid";
  message: string;
  stateCode: string;
  state: string;
  pan: string;
};

function checksumMatches(id: string) {
  // Fold alternating base-36 products, including the check character at weight one.
  let total = 0;
  for (let i = 0; i < id.length; i++) {
    const product = Number.parseInt(id.charAt(i), 36) * (1 + (i % 2));
    total += Math.floor(product / 36) + (product % 36);
  }
  return total % 36 === 0;
}

export function inspectGstin(raw: string): GstinInspection {
  const value = raw.trim();
  const unknown = { stateCode: "", state: "", pan: "" };
  if (!value) return { ...unknown, kind: "empty", message: "" };
  if (!/^\d{2}[a-zA-Z0-9]{13}$/.test(value)) {
    return {
      ...unknown,
      kind: "invalid",
      message: "Check the 15 characters, starting with a two-digit state code.",
    };
  }

  const id = value.toUpperCase();
  const stateCode = id.slice(0, 2);
  const state = states[stateCode]?.[0];
  const account = id.slice(2, 12);
  const pan = /^[A-Z]{5}\d{4}[A-Z]$/.test(account) ? account : "";
  if (stateCode === "25" || stateCode === "28") {
    return {
      stateCode,
      state: stateCode === "25" ? "Daman and Diu" : "Andhra Pradesh",
      pan,
      kind: "review",
      message: "Historical state code. Check the registration for the document date.",
    };
  }
  if (stateCode === "96" || stateCode === "99") {
    return {
      ...unknown,
      kind: "review",
      message: "Special territory code. Review the registration separately.",
    };
  }
  if (!state) return { ...unknown, kind: "invalid", message: "Unrecognized GST state code." };

  const fields = { stateCode, state, pan };
  // TAN-based deductors, ISDs, UINs and other special IDs have their own formats.
  if (id[13] !== "Z" || /^[A-Z]{4}\d{5}[A-Z]$/.test(account)) {
    return {
      ...fields,
      kind: "review",
      message: "Outside the regular PAN-based format. Review the registration separately.",
    };
  }
  if (!pan) return { ...fields, kind: "invalid", message: "Check the embedded PAN format." };
  if (id[12] === "0") {
    return {
      ...fields,
      kind: "invalid",
      message: "Check the registration sequence at position 13.",
    };
  }
  if (!checksumMatches(id)) {
    return { ...fields, kind: "invalid", message: "Checksum mismatch. Check the source document." };
  }
  return {
    ...fields,
    kind: "standard",
    message: "Format and checksum pass offline. Registration status is unknown.",
  };
}
