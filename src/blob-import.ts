/**
 * One-off: moves the order.json files that earlier versions saved publicly in Vercel Blob
 * into the private database, then deletes them. Images stay where they are.
 */
import { del, list } from "@vercel/blob";
import { FITS, SHIPPING, SIZES } from "./catalog.js";
import type { Db, NewOrder } from "./db.js";
import { log } from "./log.js";

interface OldOrder {
  request_id: string;
  received_at: string;
  quoted_price: NewOrder["quote"];
  note: string | null;
  image: { url: string; mime_type?: string; bytes?: number };
  prodigi_order: {
    shippingMethod: string;
    recipient: {
      name: string;
      email: string;
      phoneNumber?: string;
      address: { line1: string; line2?: string; townOrCity: string; stateOrCounty?: string; postalOrZipCode: string; countryCode: string };
    };
    items: { sku: string; copies: number; sizing: string; attributes: { color: string } }[];
  };
}

const keyOf = <T extends Record<string, unknown>>(obj: T, pick: (v: T[keyof T]) => unknown, value: string) =>
  (Object.keys(obj) as (keyof T & string)[]).find((k) => pick(obj[k]) === value);

export function oldOrderToRow(o: OldOrder): NewOrder {
  const item = o.prodigi_order.items[0]!;
  const r = o.prodigi_order.recipient;
  const a = r.address;
  return {
    id: o.request_id,
    created_at: new Date(o.received_at),
    link_id: "shared",
    client: null,
    who: null,
    size: keyOf(SIZES, (v) => v.sku, item.sku) ?? item.sku,
    frame_color: item.attributes.color,
    fit: keyOf(FITS, (v) => v.sizing, item.sizing) ?? item.sizing,
    copies: item.copies,
    shipping: keyOf(SHIPPING, (v) => v, o.prodigi_order.shippingMethod) ?? o.prodigi_order.shippingMethod.toLowerCase(),
    note: o.note,
    recipient: {
      name: r.name,
      email: r.email,
      ...(r.phoneNumber ? { phone: r.phoneNumber } : {}),
      address: {
        line1: a.line1,
        ...(a.line2 ? { line2: a.line2 } : {}),
        city: a.townOrCity,
        ...(a.stateOrCounty ? { state: a.stateOrCounty } : {}),
        postal_code: a.postalOrZipCode,
        country_code: a.countryCode,
      },
    },
    quote: o.quoted_price,
    image_url: o.image.url,
    image_mime: o.image.mime_type ?? null,
    image_bytes: o.image.bytes ?? null,
    prodigi_order: o.prodigi_order,
  };
}

/** Runs once (remembered in the meta table). Returns how many orders were moved. */
export async function importOldBlobOrders(db: Db, blobToken: string | undefined): Promise<number> {
  if (!blobToken || (await db.getMeta("blob_orders_imported"))) return 0;
  let moved = 0;
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: "requests/", cursor, token: blobToken, limit: 1000 });
    for (const b of page.blobs.filter((x) => /\/order(-[^/]*)?\.json$/.test(x.pathname))) {
      try {
        const res = await fetch(b.url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const row = oldOrderToRow((await res.json()) as OldOrder);
        await db.insertOrder(row);
        await db.addOrderEvent(row.id, "Request received (moved from the old public file)", row.created_at);
        await del(b.url, { token: blobToken });
        moved++;
      } catch (err) {
        log("blob_import.failed", { path: b.pathname, error: String(err) });
        return moved; // try again next time; the flag stays unset
      }
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  await db.setMeta("blob_orders_imported", new Date().toISOString());
  log("blob_import.done", { moved });
  return moved;
}
