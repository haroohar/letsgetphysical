/**
 * Print inbox: the first public version of the server. One tool takes an image and
 * saves it to the owner's Google Drive for manual handling. No quality checks, no
 * payment, no ordering yet.
 */
import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { downloadImage, IntakeError, type DownloadConfig } from "../download.js";
import { log, redactUrl } from "../log.js";
import { SinkError, type ImageSink } from "./drive.js";

export interface InboxDeps {
  sink: ImageSink;
  download: DownloadConfig;
  /** Overridable for tests. */
  fetchImage?: (url: string) => Promise<Buffer>;
  now?: () => Date;
}

const FORMATS: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: "image/png", ext: "png", test: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { mime: "image/jpeg", ext: "jpg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: "image/webp",
    ext: "webp",
    test: (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
  },
];

export function sniffImage(bytes: Buffer) {
  return FORMATS.find((f) => f.test(bytes)) ?? null;
}

function reply(text: string, structured: Record<string, unknown>, isError = false): CallToolResult {
  return { ...(isError ? { isError } : {}), content: [{ type: "text", text }], structuredContent: structured };
}

export function createInboxServer(deps: InboxDeps): McpServer {
  const now = deps.now ?? (() => new Date());
  const fetchImage = deps.fetchImage ?? ((url: string) => downloadImage(url, deps.download));
  const server = new McpServer({ name: "print-from-chat", version: "0.2.0" });

  server.registerTool(
    "send_image_for_print",
    {
      title: "Send an image for printing",
      description: [
        "Use when the user wants to print an image (for example as a poster or framed print).",
        "In ChatGPT, pass the image as the `image` file parameter. In other apps, pass a public https link as `image_url`.",
        "Put what the user asked for (size, frame, anything else) in `note`.",
        "The image is sent to the print team, who follow up by hand. Nothing is charged at this step.",
        "Tell the user it was received and give them the request_id.",
      ].join(" "),
      inputSchema: {
        image: z
          .object({
            download_url: z.string().describe("Temporary download URL provided by ChatGPT"),
            file_id: z.string().optional(),
          })
          .optional()
          .describe("The image to print, passed as a file by ChatGPT"),
        image_url: z.string().max(4000).optional().describe("A public https link to the image, for apps that can't pass files"),
        note: z.string().max(1000).optional().describe('What the user asked for, e.g. "50 × 70 cm, black frame"'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: {
        "openai/fileParams": ["image"],
        "openai/toolInvocation/invoking": "Sending your image…",
        "openai/toolInvocation/invoked": "Image sent",
      },
    },
    async ({ image, image_url, note }) => {
      const url = image?.download_url ?? image_url;
      if (!url) {
        return reply(
          "No image arrived. Ask the user to attach or generate the image and try again, or to share a public https link to it.",
          { ok: false, error_code: "no_image" },
          true,
        );
      }
      const requestId = `pr_${now().toISOString().slice(0, 10).replace(/-/g, "")}_${randomBytes(4).toString("hex")}`;
      log("inbox.request", { request_id: requestId, via: image ? "fileparams" : "image_url", url: redactUrl(url), note_len: note?.length ?? 0 });

      let bytes: Buffer;
      try {
        bytes = await fetchImage(url);
      } catch (err) {
        const message = err instanceof IntakeError ? err.message : "We couldn't download the image.";
        log("inbox.download_failed", { request_id: requestId, error: String(err) });
        return reply(`${message} Ask the user to try again or attach the image again.`, { ok: false, error_code: "download_failed" }, true);
      }

      const format = sniffImage(bytes);
      if (!format) {
        log("inbox.not_an_image", { request_id: requestId, bytes: bytes.length });
        return reply("That file isn't a PNG, JPEG or WebP image, so it can't be printed.", { ok: false, error_code: "unsupported_format" }, true);
      }

      const stamp = now().toISOString().replace(/[:T]/g, "-").slice(0, 19);
      const filename = `${stamp} ${requestId}.${format.ext}`;
      const description = [`Request ${requestId}`, `Received ${now().toISOString()}`, note ? `Note: ${note}` : "No note"].join("\n");
      try {
        const saved = await deps.sink.save({ filename, mimeType: format.mime, bytes, description });
        log("inbox.saved", { request_id: requestId, file_id: saved.fileId, bytes: bytes.length, mime: format.mime });
        return reply(
          `The image was received for printing (request ${requestId}). The print team will follow up. Nothing has been charged.`,
          { ok: true, request_id: requestId, received_bytes: bytes.length, format: format.mime },
        );
      } catch (err) {
        log("inbox.save_failed", { request_id: requestId, error: err instanceof SinkError ? err.message : String(err) });
        return reply("We couldn't save the image just now. Please try again in a minute.", { ok: false, error_code: "save_failed", request_id: requestId }, true);
      }
    },
  );

  return server;
}
