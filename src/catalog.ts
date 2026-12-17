/**
 * What we sell, and how each choice maps to Prodigi's order API.
 * https://www.prodigi.com/print-api/docs/v4/
 *
 * One product: a classic framed fine-art print (Prodigi "GLOBAL-CFP" range, no mount,
 * Perspex glaze). GLOBAL-CFP-12X16 is confirmed on Prodigi's site. The 16X20 and 20X28
 * SKUs follow the same naming pattern; confirm them with GET /v4.0/products/{sku} before
 * the first real order.
 */
export const SIZES = {
  "30x40cm": { sku: "GLOBAL-CFP-12X16", label: "30 × 40 cm (12 × 16 in)" },
  "40x50cm": { sku: "GLOBAL-CFP-16X20", label: "40 × 50 cm (16 × 20 in)" },
  "50x70cm": { sku: "GLOBAL-CFP-20X28", label: "50 × 70 cm (20 × 28 in)" },
} as const;
export type Size = keyof typeof SIZES;

/** Prodigi item attribute `color`. */
export const FRAME_COLORS = ["black", "white"] as const;
export type FrameColor = (typeof FRAME_COLORS)[number];

/** Prodigi item `sizing`: how the image is placed in the print area. */
export const FITS = {
  crop: { sizing: "fillPrintArea", label: "Fill the frame; edges are cropped if the shape differs" },
  whole_image: { sizing: "fitPrintArea", label: "Show the whole image; white borders if the shape differs" },
} as const;
export type Fit = keyof typeof FITS;

/** Prodigi order `shippingMethod`. */
export const SHIPPING = {
  budget: "Budget",
  standard: "Standard",
  express: "Express",
} as const;
export type Shipping = keyof typeof SHIPPING;

export const MAX_COPIES = 5;

/** Prices are quoted in this currency. */
export const CURRENCY = "USD";

/** Customer price = Prodigi's quote (print + shipping + tax). No margin for now. */
export function customerPrice(prodigiTotal: number): number {
  return Math.round(prodigiTotal * 100) / 100;
}
