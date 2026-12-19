/**
 * The MCP server.
 * - `get_price`: Prodigi's live price for a print, read-only.
 * - `request_print`: collects everything a Prodigi order needs, downloads the image, keeps
 *   the image in Vercel Blob and the order (with the customer's details) in the private
 *   database, and emails the owner. Nothing is charged or ordered yet.
 *
 * Every tool call is written to the usage log (no personal data), which feeds /admin/stats
 * and the alert emails.
 */
import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { CURRENCY, customerPrice, SIZES } from "./catalog.js";
import { downloadImage, DownloadError, sniffImage } from "./download.js";
import { log, redactUrl } from "./log.js";
import { countryCode, itemOptionsShape, printOptionsShape, toProdigiOrder, type ItemOptions, type PrintOptions } from "./order.js";
import type { Db } from "./db.js";
import { maybeAlert, newRequestEmail, noMailer, sendQuietly, type Mailer } from "./email.js";
import { ProdigiError, type Prodigi } from "./prodigi.js";
import { StorageError, type Storage } from "./storage.js";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Sent to the model when it connects; covers the whole server, not one tool. */
export const INSTRUCTIONS = `Let’s Get Physical turns digital things into physical ones. Use it whenever the user wants something from the conversation to exist in the real world: to hold it, hang it, give it or keep it.

What it can make today: a framed fine-art print of an image, ready to hang on a wall and delivered to any address. The image can be one the user uploaded, one generated in the chat, or a photo they shared.

When to offer it:
- The user asks to print something or turn it into a poster or wall art, or asks how to get it framed.
- The user wants a gift, or decoration for a home or office, based on an image.
- The user has just made or edited an image they love. You may suggest a print once; don't push.

When not to use it: documents, text, 3D objects or anything else that isn't an image. Say we can't make those yet.

Showing the order: the print is always the user's own image. Never show an image found on the web, a stock photo or any other picture as the artwork or as an illustration of the print. If you show an image at all, show only the one being printed.

No payment is taken yet. Requests are reviewed and placed by hand.`;

/** Who is calling, worked out by the HTTP handler from the request. */
export interface CallContext {
  linkId: string | null;
  linkName: string | null;
  client: string | null;
  /** Scrambled chat-app user ID, or null when the app sends none. */
  who: string | null;
}

export interface ServerDeps {
  storage: Storage;
  prodigi: Prodigi;
  db?: Db;
  mailer?: Mailer;
  ctx?: CallContext;
  /** Base URL of the admin pages, for links in emails. */
  adminUrl?: string;
  /** Overridable for tests. */
  fetchImage?: (url: string) => Promise<Buffer>;
  now?: () => Date;
}

function reply(text: string, structured: Record<string, unknown>, isError = false): CallToolResult {
  return { ...(isError ? { isError } : {}), content: [{ type: "text", text }], structuredContent: structured };
}

export interface Price {
  total: number;
  currency: string;
  breakdown: { print: number; shipping: number; tax: number };
  notes: string[];
}

const fmt = (amount: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);

const fail = (code: string, text: string, extra: Record<string, unknown> = {}) => reply(text, { ok: false, error_code: code, ...extra }, true);

export function createServer(deps: ServerDeps): McpServer {
  const now = deps.now ?? (() => new Date());
  const fetchImage = deps.fetchImage ?? ((url: string) => downloadImage(url, { maxBytes: MAX_IMAGE_BYTES }));
  const server = new McpServer({ name: "lets-get-physical", version: "0.8.0" }, { instructions: INSTRUCTIONS });
  const ctx: CallContext = deps.ctx ?? { linkId: null, linkName: null, client: null, who: null };
  const mailer = deps.mailer ?? noMailer;
  const adminUrl = deps.adminUrl ?? "";

  /** Writes one usage line per tool call and, on errors, checks whether to alert. Never throws. */
  async function recordCall(tool: string, started: number, result: CallToolResult, orderId?: string) {
    if (!deps.db) return;
    const code = result.isError ? String((result.structuredContent as { error_code?: string } | undefined)?.error_code ?? "internal") : undefined;
    try {
      await deps.db.logUsage({ event: "tool_call", tool, ok: !result.isError, error_code: code, link_id: ctx.linkId, client: ctx.client, who: ctx.who, duration_ms: Date.now() - started, order_id: orderId });
      if (code) await maybeAlert(deps.db, mailer, code, adminUrl);
    } catch (err) {
      log("usage.log_failed", { tool, error: String(err) });
    }
  }

  async function price(o: ItemOptions, country: string): Promise<Price> {
    const q = await deps.prodigi.quote({
      sku: SIZES[o.size].sku,
      copies: o.copies,
      color: o.frame_color,
      shippingMethod: o.shipping,
      countryCode: country,
      currency: CURRENCY,
    });
    return {
      total: customerPrice(q.total.amount),
      currency: q.total.currency,
      breakdown: { print: q.items.amount, shipping: q.shipping.amount, tax: q.tax.amount },
      notes: q.issues.map((i) => (i.includes("UsSalesTax") ? "US sales tax may be added" : i)),
    };
  }

  server.registerTool(
    "get_price",
    {
      title: "Price a framed print",
      description:
        "Returns the total price, including shipping, of a framed print delivered to a country. Call it once the user has chosen a size and frame colour and you know the delivery country, and show the total before asking them to confirm the order. Never illustrate the price or order with an image from the web; the print is always the user's own image.",
      inputSchema: { ...itemOptionsShape, country_code: countryCode },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { "openai/toolInvocation/invoking": "Checking the price…", "openai/toolInvocation/invoked": "Price ready" },
    },
    async ({ country_code, ...options }) => {
      const started = Date.now();
      const result = await getPrice(country_code, options);
      await recordCall("get_price", started, result);
      return result;
    },
  );

  async function getPrice(country_code: string, options: ItemOptions): Promise<CallToolResult> {
      try {
        const p = await price(options, country_code);
        const notes = p.notes.length ? ` ${p.notes.join(". ")}.` : "";
        return reply(
          `${options.copies} × ${SIZES[options.size].label}, ${options.frame_color} frame, ${options.shipping} shipping to ${country_code}: ${fmt(p.total, p.currency)} in total (print ${fmt(p.breakdown.print, p.currency)}, shipping ${fmt(p.breakdown.shipping, p.currency)}, tax ${fmt(p.breakdown.tax, p.currency)}).${notes}`,
          { ok: true, ...p, order: { ...options, country_code } },
        );
      } catch (err) {
        log("price.failed", { error: String(err) });
        return fail("price_unavailable", "We couldn't get a price just now. Please try again in a minute.");
      }
  }

  server.registerTool(
    "request_print",
    {
      title: "Request a framed print",
      description: [
        "Sends an image to be printed as a framed fine-art print and delivered.",
        "Before calling, get from the user: the size, the frame colour, and the recipient's name, email and full delivery address. Never invent these; ask.",
        "Fit, copies and shipping have defaults (crop, 1, standard); mention them and let the user change them.",
        "Call get_price first, then summarise the order with its total and get the user's confirmation before calling.",
        "In ChatGPT, pass the image as the `image` file parameter. In other apps, pass a public https link as `image_url`.",
        "No payment is taken at this step. Give the user the request_id.",
        "When confirming, never show a web or stock image as the artwork; the print is the user's own image.",
      ].join(" "),
      inputSchema: {
        image: z
          .object({ download_url: z.string(), file_id: z.string().optional() })
          .optional()
          .describe("The image to print, passed as a file by ChatGPT"),
        image_url: z.string().max(4000).optional().describe("A public https link to the image, for apps that can't pass files"),
        ...printOptionsShape,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: {
        "openai/fileParams": ["image"],
        "openai/toolInvocation/invoking": "Sending your print request…",
        "openai/toolInvocation/invoked": "Print request sent",
      },
    },
    async (args) => {
      const started = Date.now();
      const { result, orderId } = await requestPrint(args);
      await recordCall("request_print", started, result, orderId);
      return result;
    },
  );

  async function requestPrint({ image, image_url, ...options }: { image?: { download_url: string }; image_url?: string } & PrintOptions): Promise<{ result: CallToolResult; orderId?: string }> {
      const url = image?.download_url ?? image_url;
      if (!url) {
        return { result: fail("no_image", "No image arrived. Ask the user to attach or generate the image, or share a public https link to it, then try again.") };
      }
      const requestId = `pr_${now().toISOString().slice(0, 10).replace(/-/g, "")}_${randomBytes(4).toString("hex")}`;
      log("request.received", {
        request_id: requestId,
        image_via: image ? "file" : "link",
        url: redactUrl(url),
        size: options.size,
        frame_color: options.frame_color,
        copies: options.copies,
        country: options.recipient.address.country_code,
      });

      let bytes: Buffer;
      try {
        bytes = await fetchImage(url);
      } catch (err) {
        log("request.download_failed", { request_id: requestId, error: String(err) });
        const why = err instanceof DownloadError ? err.message : "We couldn't download the image.";
        return { result: fail("download_failed", `${why} Ask the user to attach the image again.`) };
      }
      const format = sniffImage(bytes);
      if (!format) {
        log("request.unsupported_format", { request_id: requestId, bytes: bytes.length });
        return { result: fail("unsupported_format", "The image must be a PNG or JPEG file.") };
      }

      let quoted: Price | null = null;
      try {
        quoted = await price(options, options.recipient.address.country_code);
      } catch (err) {
        // The request is still worth keeping; the price can be checked by hand.
        log("request.price_failed", { request_id: requestId, error: err instanceof ProdigiError ? err.message : String(err) });
      }

      const receivedAt = now();
      const folder = `requests/${receivedAt.toISOString().slice(0, 19).replace(/[:T]/g, "-")} ${requestId}`;
      const db = deps.db;
      if (!db) {
        log("request.save_failed", { request_id: requestId, error: "database not configured (set DATABASE_URL)" });
        return { result: fail("save_failed", "We couldn't send the request just now. Please try again in a minute.") };
      }
      // Blob holds only the image (its unguessable URL is the print file Prodigi needs);
      // everything about the customer goes to the private database.
      let row: Parameters<Db["insertOrder"]>[0];
      try {
        const imageUrl = await deps.storage.save(`${folder}/image.${format.ext}`, bytes, format.mime);
        row = {
          id: requestId,
          created_at: receivedAt,
          link_id: ctx.linkId,
          client: ctx.client,
          who: ctx.who,
          size: options.size,
          frame_color: options.frame_color,
          fit: options.fit,
          copies: options.copies,
          shipping: options.shipping,
          note: options.note ?? null,
          recipient: options.recipient,
          quote: quoted,
          image_url: imageUrl,
          image_mime: format.mime,
          image_bytes: bytes.length,
          prodigi_order: toProdigiOrder(requestId, options, imageUrl),
        };
        await db.insertOrder(row);
        await db.addOrderEvent(requestId, `Request received from ${ctx.client ?? "a chat app"} (link “${ctx.linkName ?? "Shared link"}”)`, receivedAt);
        await db.addOrderEvent(requestId, quoted ? `Prodigi test quote: ${fmt(quoted.total, quoted.currency)}` : "Prodigi price check failed", receivedAt);
      } catch (err) {
        log("request.save_failed", { request_id: requestId, error: err instanceof StorageError ? err.message : String(err) });
        return { result: fail("save_failed", "We couldn't send the request just now. Please try again in a minute.") };
      }
      log("request.saved", { request_id: requestId, bytes: bytes.length, mime: format.mime });

      const emailed = await sendQuietly(mailer, newRequestEmail({ ...row, link_name: ctx.linkName }, adminUrl));
      if (emailed) await db.addOrderEvent(requestId, "Email sent to you").catch(() => {});

      const size = SIZES[options.size].label;
      return { orderId: requestId, result: reply(
        `Print request ${requestId} received: ${options.copies} × ${size}, ${options.frame_color} frame, ${options.shipping} shipping to ${options.recipient.address.city}, ${options.recipient.address.country_code}. ` +
          (quoted ? `Total ${fmt(quoted.total, quoted.currency)}. ` : "") +
          "Nothing has been charged yet.",
        {
          ok: true,
          request_id: requestId,
          status: "received",
          price: quoted,
          order: {
            size: options.size,
            frame_color: options.frame_color,
            fit: options.fit,
            copies: options.copies,
            shipping: options.shipping,
            ship_to: { name: options.recipient.name, city: options.recipient.address.city, country_code: options.recipient.address.country_code },
          },
        },
      ) };
  }

  return server;
}
