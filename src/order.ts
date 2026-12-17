/**
 * A print request as collected in chat, and the Prodigi order it becomes.
 * The tool's input schema is built from these definitions, so what the user is asked for
 * is exactly what a Prodigi order needs.
 */
import { z } from "zod";
import { FITS, FRAME_COLORS, MAX_COPIES, SHIPPING, SIZES } from "./catalog.js";

const enumOf = <T extends Record<string, unknown>>(obj: T) => z.enum(Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]]);

export const countryCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, "Two-letter ISO country code, e.g. US")
  .transform((c) => c.toUpperCase())
  .describe("Two-letter ISO country code of the delivery address, e.g. US, GB, IL");

/** Prodigi `recipient`. Required fields match Prodigi's; email is required so we can follow up. */
export const recipientSchema = z.object({
  name: z.string().trim().min(1).max(100).describe("Full name of the person receiving the print"),
  email: z.email().max(200).describe("Email for order updates"),
  phone: z.string().trim().max(40).optional().describe("Phone number, recommended for international delivery"),
  address: z.object({
    line1: z.string().trim().min(1).max(200).describe("Street address"),
    line2: z.string().trim().max(200).optional().describe("Apartment, suite, etc."),
    city: z.string().trim().min(1).max(100).describe("Town or city"),
    state: z.string().trim().max(100).optional().describe("State, county or region"),
    postal_code: z.string().trim().min(1).max(20).describe("Postal or ZIP code"),
    country_code: countryCode,
  }),
});
export type Recipient = z.infer<typeof recipientSchema>;

/** Choices that decide the price. */
export const itemOptionsShape = {
  size: enumOf(SIZES).describe(`Print size: ${Object.entries(SIZES).map(([k, v]) => `${k} = ${v.label}`).join("; ")}`),
  frame_color: z.enum(FRAME_COLORS).describe("Frame colour"),
  fit: enumOf(FITS)
    .default("crop")
    .describe(`How the image fills the frame: ${Object.entries(FITS).map(([k, v]) => `${k} = ${v.label}`).join("; ")}`),
  copies: z.number().int().min(1).max(MAX_COPIES).default(1).describe(`Number of identical prints, 1 to ${MAX_COPIES}`),
  shipping: enumOf(SHIPPING).default("standard").describe("Shipping speed"),
};

export const printOptionsShape = {
  ...itemOptionsShape,
  recipient: recipientSchema,
  note: z.string().trim().max(1000).optional().describe("Anything else the user asked for"),
};

const itemOptions = z.object(itemOptionsShape);
export type ItemOptions = z.infer<typeof itemOptions>;
const printOptions = z.object(printOptionsShape);
export type PrintOptions = z.infer<typeof printOptions>;

/** Prodigi v4 create-order body (POST /v4.0/orders). */
export interface ProdigiOrder {
  merchantReference: string;
  idempotencyKey: string;
  shippingMethod: (typeof SHIPPING)[keyof typeof SHIPPING];
  recipient: {
    name: string;
    email: string;
    phoneNumber?: string;
    address: {
      line1: string;
      line2?: string;
      townOrCity: string;
      stateOrCounty?: string;
      postalOrZipCode: string;
      countryCode: string;
    };
  };
  items: {
    merchantReference: string;
    sku: string;
    copies: number;
    sizing: (typeof FITS)[keyof typeof FITS]["sizing"];
    attributes: { color: string };
    /** `url` must be a public link to the print file; null until one is published. */
    assets: { printArea: "default"; url: string | null }[];
  }[];
}

export function toProdigiOrder(requestId: string, o: PrintOptions, printFileUrl: string | null): ProdigiOrder {
  const r = o.recipient;
  const a = r.address;
  return {
    merchantReference: requestId,
    idempotencyKey: requestId,
    shippingMethod: SHIPPING[o.shipping],
    recipient: {
      name: r.name,
      email: r.email,
      ...(r.phone ? { phoneNumber: r.phone } : {}),
      address: {
        line1: a.line1,
        ...(a.line2 ? { line2: a.line2 } : {}),
        townOrCity: a.city,
        ...(a.state ? { stateOrCounty: a.state } : {}),
        postalOrZipCode: a.postal_code,
        countryCode: a.country_code,
      },
    },
    items: [
      {
        merchantReference: `${requestId}-1`,
        sku: SIZES[o.size].sku,
        copies: o.copies,
        sizing: FITS[o.fit].sizing,
        attributes: { color: o.frame_color },
        assets: [{ printArea: "default", url: printFileUrl }],
      },
    ],
  };
}
