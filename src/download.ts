/** Downloads the image from the link the chat app provides (ChatGPT's temporary file URL, or any https link). */
import { log, redactUrl } from "./log.js";

export class DownloadError extends Error {}

export interface DownloadOptions {
  maxBytes: number;
  timeoutMs?: number;
}

export async function downloadImage(url: string, opts: DownloadOptions): Promise<Buffer> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new DownloadError("The image link is not a valid URL.");
  }
  if (parsed.protocol !== "https:") throw new DownloadError("The image link must use https.");

  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(parsed, { signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000), redirect: "follow" });
  } catch (err) {
    log("download.error", { url: redactUrl(url), error: String(err) });
    throw new DownloadError("We couldn't download the image.");
  }
  log("download.response", { url: redactUrl(url), status: res.status, ms: Date.now() - started });
  if (!res.ok || !res.body) throw new DownloadError(`We couldn't download the image (HTTP ${res.status}).`);

  const tooLarge = () => new DownloadError(`The image is larger than ${Math.round(opts.maxBytes / 1024 / 1024)} MB.`);
  if (Number(res.headers.get("content-length") ?? 0) > opts.maxBytes) throw tooLarge();
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > opts.maxBytes) throw tooLarge();
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

const FORMATS = [
  { mime: "image/png", ext: "png", test: (b: Buffer) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { mime: "image/jpeg", ext: "jpg", test: (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
] as const;

/** Prodigi accepts JPEG and PNG print files. */
export function sniffImage(bytes: Buffer) {
  return FORMATS.find((f) => f.test(bytes)) ?? null;
}
