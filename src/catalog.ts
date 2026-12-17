/**
 * v1 catalog (PRD: v1 catalog, pricing and markets).
 * One product, three sizes, two frame colours. Exact Prodigi SKUs and prices come
 * from the Prodigi product API and sandbox quotes in phase 3; these are placeholders.
 */
export type Frame = "black" | "white";
export const FRAMES: readonly Frame[] = ["black", "white"];

export interface PrintSize {
  /** Placeholder SKU until Prodigi SKUs are pulled from the product API. */
  sku: string;
  label: string;
  /** Short side and long side in centimetres; orientation is picked from the image. */
  shortCm: number;
  longCm: number;
  /** Stub all-in price in cents (USD), replaced by real quotes in phase 3. */
  stubPriceCents: number;
}

export const PRODUCT = {
  id: "framed-fine-art",
  name: "Framed fine-art (giclée) print",
  currency: "USD",
} as const;

export const SIZES: readonly PrintSize[] = [
  { sku: "STUB-FRA-30x40", label: "30 × 40 cm", shortCm: 30, longCm: 40, stubPriceCents: 8900 },
  { sku: "STUB-FRA-40x50", label: "40 × 50 cm", shortCm: 40, longCm: 50, stubPriceCents: 11900 },
  { sku: "STUB-FRA-50x70", label: "50 × 70 cm", shortCm: 50, longCm: 70, stubPriceCents: 15900 },
];

export function findSize(sku: string): PrintSize | undefined {
  return SIZES.find((s) => s.sku === sku);
}
