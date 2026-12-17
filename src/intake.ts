/**
 * Stage 1 of the quality gate: intake (PRD: Quality-check pipeline → Intake).
 *
 * Downloads the image right away (ChatGPT's download URL is temporary), enforces the
 * size and format limits, and reads dimensions. Phase 1 keeps the bytes in memory;
 * phase 2 converts to sRGB, strips EXIF (keeping C2PA in logs) and writes to R2.
 */
import { createHash } from "node:crypto";
import sharp, { type Metadata } from "sharp";
import type { Config } from "./config.js";
import { log, redactUrl } from "./log.js";

export class IntakeError extends Error {
  constructor(
    readonly code:
      | "download_failed"
      | "bad_url"
      | "too_large"
      | "unsupported_format"
      | "undecodable"
      | "animated",
    message: string,
  ) {
    super(message);
  }
}

export interface IntakeResult {
  bytes: Buffer;
  contentHash: string;
  format: "png" | "jpeg" | "webp";
  width: number;
  height: number;
  hasAlpha: boolean;
}

const SUPPORTED = new Set(["png", "jpeg", "webp"]);
const DOWNLOAD_TIMEOUT_MS = 20_000;

export async function downloadImage(url: string, config: Config): Promise<Buffer> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new IntakeError("bad_url", "The image link is not a valid URL.");
  }
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  const httpAllowed = config.mode === "test" && isLocal;
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && httpAllowed)) {
    throw new IntakeError("bad_url", "The image link must use https.");
  }
  if (config.allowedImageHosts.length && !config.allowedImageHosts.includes(parsed.hostname.toLowerCase())) {
    throw new IntakeError("bad_url", `Images can't be downloaded from ${parsed.hostname}.`);
  }

  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(parsed, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: "follow" });
  } catch (err) {
    log("intake.download_error", { url: redactUrl(url), error: String(err) });
    throw new IntakeError("download_failed", "We couldn't download the image from ChatGPT.");
  }
  log("intake.download_response", {
    url: redactUrl(url),
    status: res.status,
    contentType: res.headers.get("content-type"),
    contentLength: res.headers.get("content-length"),
    ms: Date.now() - started,
  });
  if (!res.ok || !res.body) {
    throw new IntakeError("download_failed", `We couldn't download the image (HTTP ${res.status}).`);
  }
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > config.maxImageBytes) throw tooLarge(config);

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > config.maxImageBytes) throw tooLarge(config);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function tooLarge(config: Config): IntakeError {
  const mb = Math.round(config.maxImageBytes / 1024 / 1024);
  return new IntakeError("too_large", `The image is larger than the ${mb} MB limit.`);
}

export async function inspectImage(bytes: Buffer): Promise<IntakeResult> {
  let meta: Metadata;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    throw new IntakeError("undecodable", "The file couldn't be read as an image.");
  }
  if (!meta.format || !SUPPORTED.has(meta.format)) {
    throw new IntakeError("unsupported_format", "Only PNG, JPEG and WebP images can be printed.");
  }
  if ((meta.pages ?? 1) > 1) {
    throw new IntakeError("animated", "Animated images can't be printed. Use a still image.");
  }
  if (!meta.width || !meta.height) {
    throw new IntakeError("undecodable", "The image has no readable dimensions.");
  }
  // EXIF orientation 5–8 swaps width and height.
  const swap = (meta.orientation ?? 1) >= 5;
  return {
    bytes,
    contentHash: createHash("sha256").update(bytes).digest("hex"),
    format: meta.format as IntakeResult["format"],
    width: swap ? meta.height : meta.width,
    height: swap ? meta.width : meta.height,
    hasAlpha: Boolean(meta.hasAlpha),
  };
}
