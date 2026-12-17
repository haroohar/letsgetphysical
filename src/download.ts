/**
 * Downloads an image from a client-provided URL (ChatGPT's temporary file URL, or any
 * https link). Kept free of image libraries so the lightweight print inbox can use it.
 */
import type { Config } from "./config.js";
import { log, redactUrl } from "./log.js";
import type { ReasonCode } from "./reasons.js";

export type DownloadConfig = Pick<Config, "mode" | "allowedImageHosts" | "maxImageBytes">;

export class IntakeError extends Error {
  constructor(
    readonly code: Extract<ReasonCode, "download_failed" | "bad_url" | "too_large" | "unsupported_format" | "undecodable" | "animated">,
    message: string,
  ) {
    super(message);
  }
}

const DOWNLOAD_TIMEOUT_MS = 20_000;

export async function downloadImage(url: string, config: DownloadConfig): Promise<Buffer> {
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

function tooLarge(config: DownloadConfig): IntakeError {
  const mb = Math.round(config.maxImageBytes / 1024 / 1024);
  return new IntakeError("too_large", `The image is larger than the ${mb} MB limit.`);
}

