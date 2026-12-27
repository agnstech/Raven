import type { StockItem } from "./inventory.ts";

// Code 128 widths, alternating bars and spaces, indexed by symbol value.
const patterns = `
212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212
112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131
311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321
112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121
313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111
314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114
122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212
124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113
114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112
`
  .trim()
  .split(/\s+/);

export function skuIndex(items: readonly Pick<StockItem, "id" | "sku">[]) {
  const index = new Map<string, string | null>();
  for (const item of items) {
    const key = item.sku?.trim().toLowerCase();
    if (key) index.set(key, index.has(key) ? null : item.id);
  }
  return index;
}

export function labelError(sku: string, index: ReturnType<typeof skuIndex>) {
  if (!sku?.trim()) return "Add an SKU first.";
  if (index.get(sku.trim().toLowerCase()) === null) return "Duplicate SKU. Assign a unique code.";
  if (sku !== sku.trim()) return "Remove spaces at the ends of the SKU.";
  if (/[^ -~]/.test(sku)) return "Use printable ASCII characters only.";
  if (sku.length > 24) return "Use up to 24 characters for this label size.";
  return "";
}

export function code128(sku: string) {
  if (!/^[ -~]{1,24}$/.test(sku)) throw new Error("Invalid Code 128 label");
  const data = Array.from(sku, (char) => char.charCodeAt(0) - 32);
  const checksum = data.reduce((sum, value, i) => sum + (i + 1) * value, 104) % 103;
  let x = 10;
  let path = "";
  for (const symbol of [104, ...data, checksum, 106]) {
    const widths = patterns[symbol]!;
    for (let i = 0; i < widths.length; i++) {
      const width = Number(widths[i]);
      if (i % 2 === 0) path += `M${x} 0h${width}v50h-${width}Z`;
      x += width;
    }
  }
  return { path, modules: x + 10 };
}
