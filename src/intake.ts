/**
 * Stage 1 of the quality gate: intake (PRD: Quality-check pipeline → Intake).
 *
 * Downloads the image right away (ChatGPT's download URL is temporary), enforces the
 * size and format limits, converts to an 8-bit sRGB PNG with EXIF stripped, and keeps
 * the C2PA provenance record (if any) for our logs. Object storage (R2) comes later;
 * bytes are kept in memory for now.
 */
import { createHash } from "node:crypto";
import sharp, { type Metadata } from "sharp";
import { IntakeError } from "./download.js";

export { IntakeError, downloadImage } from "./download.js";

export interface IntakeResult {
  /** sRGB PNG, orientation applied, metadata stripped. Everything downstream uses this. */
  bytes: Buffer;
  /** SHA-256 of the original file, so a repeat image reuses earlier results. */
  contentHash: string;
  format: "png" | "jpeg" | "webp";
  width: number;
  height: number;
  hasAlpha: boolean;
  originalBytes: number;
  c2pa: C2paRecord | null;
}

export interface C2paRecord {
  container: "png:caBX" | "jpeg:APP11" | "webp:C2PA";
  bytes: number;
  sha256: string;
}

const SUPPORTED = new Set(["png", "jpeg", "webp"]);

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

  let normalised: { data: Buffer; info: { width: number; height: number; channels: number } };
  try {
    // rotate() applies EXIF orientation; output carries no EXIF/ICC metadata.
    normalised = await sharp(bytes).rotate().toColourspace("srgb").png({ compressionLevel: 3 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new IntakeError("undecodable", "The file couldn't be read as an image.");
  }

  return {
    bytes: normalised.data,
    contentHash: createHash("sha256").update(bytes).digest("hex"),
    format: meta.format as IntakeResult["format"],
    width: normalised.info.width,
    height: normalised.info.height,
    hasAlpha: normalised.info.channels === 4,
    originalBytes: bytes.length,
    c2pa: findC2pa(bytes),
  };
}

/** Locate an embedded C2PA manifest store. It is provenance metadata, not a reason to refuse. */
export function findC2pa(buf: Buffer): C2paRecord | null {
  const record = (container: C2paRecord["container"], data: Buffer): C2paRecord => ({
    container,
    bytes: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
  });

  // PNG: 8-byte signature, then length/type/data/crc chunks.
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) {
    let off = 8;
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString("latin1", off + 4, off + 8);
      if (type === "caBX") return record("png:caBX", buf.subarray(off + 8, off + 8 + len));
      if (type === "IEND") break;
      off += 12 + len;
    }
    return null;
  }

  // JPEG: APP11 (0xFFEB) segments carrying JUMBF boxes labelled c2pa.
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    const parts: Buffer[] = [];
    while (off + 4 <= buf.length && buf[off] === 0xff) {
      const marker = buf[off + 1]!;
      if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image
      const len = buf.readUInt16BE(off + 2);
      const seg = buf.subarray(off + 4, off + 2 + len);
      if (marker === 0xeb && seg.includes("c2pa")) parts.push(seg);
      off += 2 + len;
    }
    return parts.length ? record("jpeg:APP11", Buffer.concat(parts)) : null;
  }

  // WebP: RIFF container with a C2PA chunk.
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
    let off = 12;
    while (off + 8 <= buf.length) {
      const type = buf.toString("latin1", off, off + 4);
      const len = buf.readUInt32LE(off + 4);
      if (type === "C2PA") return record("webp:C2PA", buf.subarray(off + 8, off + 8 + len));
      off += 8 + len + (len % 2);
    }
  }
  return null;
}
