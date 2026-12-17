/**
 * The MCP server: one tool, `request_print`. It collects everything a Prodigi order needs,
 * downloads the image and saves both to Google Drive. Nothing is charged or ordered yet;
 * the saved order is submitted to Prodigi by hand (or by a later version of this server).
 */
import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SIZES } from "./catalog.js";
import { downloadImage, DownloadError, sniffImage } from "./download.js";
import { DriveError, type Drive } from "./drive.js";
import { log, redactUrl } from "./log.js";
import { printOptionsShape, toProdigiOrder } from "./order.js";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export interface ServerDeps {
  drive: Drive;
  /** Overridable for tests. */
  fetchImage?: (url: string) => Promise<Buffer>;
  now?: () => Date;
}

function reply(text: string, structured: Record<string, unknown>, isError = false): CallToolResult {
  return { ...(isError ? { isError } : {}), content: [{ type: "text", text }], structuredContent: structured };
}

const fail = (code: string, text: string, extra: Record<string, unknown> = {}) => reply(text, { ok: false, error_code: code, ...extra }, true);

export function createServer(deps: ServerDeps): McpServer {
  const now = deps.now ?? (() => new Date());
  const fetchImage = deps.fetchImage ?? ((url: string) => downloadImage(url, { maxBytes: MAX_IMAGE_BYTES }));
  const server = new McpServer({ name: "print-from-chat", version: "0.3.0" });

  server.registerTool(
    "request_print",
    {
      title: "Request a framed print",
      description: [
        "Sends an image to be printed as a framed fine-art print and delivered.",
        "Before calling, get from the user: the size, the frame colour, and the recipient's name, email and full delivery address. Never invent these; ask.",
        "Fit, copies and shipping have defaults (crop, 1, standard); mention them and let the user change them.",
        "Summarise the order and get the user's confirmation before calling.",
        "In ChatGPT, pass the image as the `image` file parameter. In other apps, pass a public https link as `image_url`.",
        "No payment is taken now: the print team confirms the price by email. Give the user the request_id.",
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
    async ({ image, image_url, ...options }) => {
      const url = image?.download_url ?? image_url;
      if (!url) {
        return fail("no_image", "No image arrived. Ask the user to attach or generate the image, or share a public https link to it, then try again.");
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
        return fail("download_failed", `${why} Ask the user to attach the image again.`);
      }
      const format = sniffImage(bytes);
      if (!format) {
        log("request.unsupported_format", { request_id: requestId, bytes: bytes.length });
        return fail("unsupported_format", "The image must be a PNG or JPEG file.");
      }

      const receivedAt = now().toISOString();
      const order = {
        request_id: requestId,
        received_at: receivedAt,
        note: options.note ?? null,
        image: { file: `image.${format.ext}`, mime_type: format.mime, bytes: bytes.length, source: image ? "chat_file" : "link" },
        prodigi_order: toProdigiOrder(requestId, options, null),
      };
      try {
        await deps.drive.saveRequest(`${receivedAt.slice(0, 19).replace(/[:T]/g, "-")} ${requestId}`, [
          { name: `image.${format.ext}`, mimeType: format.mime, bytes },
          { name: "order.json", mimeType: "application/json", bytes: Buffer.from(JSON.stringify(order, null, 2)) },
        ]);
      } catch (err) {
        log("request.save_failed", { request_id: requestId, error: err instanceof DriveError ? err.message : String(err) });
        return fail("save_failed", "We couldn't send the request just now. Please try again in a minute.");
      }
      log("request.saved", { request_id: requestId, bytes: bytes.length, mime: format.mime });

      const size = SIZES[options.size].label;
      return reply(
        `Print request ${requestId} received: ${options.copies} × ${size}, ${options.frame_color} frame, ${options.shipping} shipping to ${options.recipient.address.city}, ${options.recipient.address.country_code}. ` +
          `Nothing has been charged. The print team will email ${options.recipient.email} to confirm the price and payment.`,
        {
          ok: true,
          request_id: requestId,
          status: "received",
          order: {
            size: options.size,
            frame_color: options.frame_color,
            fit: options.fit,
            copies: options.copies,
            shipping: options.shipping,
            ship_to: { name: options.recipient.name, city: options.recipient.address.city, country_code: options.recipient.address.country_code },
          },
        },
      );
    },
  );

  return server;
}
