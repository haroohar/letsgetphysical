/**
 * In-memory store for phase 1. Mirrors the Postgres tables in the PRD data model
 * (artworks, quality_checks, previews, orders, events) so it can be swapped for
 * Supabase in phase 2 without changing the tool code.
 */
import { randomBytes } from "node:crypto";
import type { Frame } from "./catalog.js";
import type { Mode } from "./config.js";
import type { QualityResult } from "./quality.js";

export interface Artwork {
  id: string;
  contentHash: string;
  source: "fileparams" | "upload";
  bytes: Buffer;
  format: string;
  width: number;
  height: number;
  createdAt: Date;
  expiresAt: Date;
  quality: QualityResult;
}

export interface Crop {
  /** Centre of the crop window, 0..1 across the image. */
  x: number;
  y: number;
  /** Zoom; 1 = largest crop that fills the frame. */
  scale: number;
}

export interface Preview {
  id: string;
  artworkId: string;
  sku: string;
  frame: Frame;
  crop: Crop;
  mockup: Buffer;
  priceCents: number;
  currency: string;
  confirmationTokenHash: string;
  expiresAt: Date;
}

export type OrderStatus =
  | "awaiting_payment"
  | "paid"
  | "submitted_to_printer"
  | "in_production"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "refunded";

export interface Order {
  id: string;
  previewId: string;
  status: OrderStatus;
  environment: Mode;
  checkoutUrl: string;
  createdAt: Date;
  timeline: { at: Date; status: OrderStatus; note?: string }[];
}

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("base64url")}`;
}

export class Store {
  artworks = new Map<string, Artwork>();
  previews = new Map<string, Preview>();
  orders = new Map<string, Order>();
  private artworkByHash = new Map<string, string>();
  private previewByTokenHash = new Map<string, string>();
  private orderByPreview = new Map<string, string>();

  findArtworkByHash(hash: string): Artwork | undefined {
    const id = this.artworkByHash.get(hash);
    return id ? this.artworks.get(id) : undefined;
  }

  putArtwork(a: Artwork): void {
    this.artworks.set(a.id, a);
    this.artworkByHash.set(a.contentHash, a.id);
  }

  putPreview(p: Preview): void {
    this.previews.set(p.id, p);
    this.previewByTokenHash.set(p.confirmationTokenHash, p.id);
  }

  findPreviewByTokenHash(hash: string): Preview | undefined {
    const id = this.previewByTokenHash.get(hash);
    return id ? this.previews.get(id) : undefined;
  }

  findOrderByPreview(previewId: string): Order | undefined {
    const id = this.orderByPreview.get(previewId);
    return id ? this.orders.get(id) : undefined;
  }

  putOrder(o: Order): void {
    this.orders.set(o.id, o);
    this.orderByPreview.set(o.previewId, o.id);
  }
}
