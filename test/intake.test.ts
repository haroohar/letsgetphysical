import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { findC2pa, inspectImage } from "../src/intake.js";

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

describe("intake", () => {
  it("finds a C2PA record in a PNG caBX chunk", async () => {
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#123" } }).png().toBuffer();
    const manifest = Buffer.from("jumb....c2pa manifest store");
    // Insert caBX right after IHDR (8-byte signature + 25-byte IHDR chunk).
    const withC2pa = Buffer.concat([png.subarray(0, 33), pngChunk("caBX", manifest), png.subarray(33)]);
    const rec = findC2pa(withC2pa);
    expect(rec).toEqual({ container: "png:caBX", bytes: manifest.length, sha256: createHash("sha256").update(manifest).digest("hex") });
    // It still decodes, and the normalised output carries no C2PA or EXIF.
    const info = await inspectImage(withC2pa);
    expect(info.c2pa?.container).toBe("png:caBX");
    expect(findC2pa(info.bytes)).toBeNull();
  });

  it("finds a C2PA record in a JPEG APP11 segment", async () => {
    const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#123" } }).jpeg().toBuffer();
    const payload = Buffer.from("JP\0\0....jumbc2pa....");
    const seg = Buffer.alloc(4);
    seg.writeUInt16BE(0xffeb, 0);
    seg.writeUInt16BE(payload.length + 2, 2);
    const withC2pa = Buffer.concat([jpeg.subarray(0, 2), seg, payload, jpeg.subarray(2)]);
    expect(findC2pa(withC2pa)?.container).toBe("jpeg:APP11");
    expect(findC2pa(jpeg)).toBeNull();
  });

  it("applies EXIF orientation and strips metadata", async () => {
    const src = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#456" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const info = await inspectImage(src);
    expect([info.width, info.height]).toEqual([200, 300]);
    const meta = await sharp(info.bytes).metadata();
    expect(meta.format).toBe("png");
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it("converts 16-bit images to 8-bit sRGB", async () => {
    const src = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#789" } }).toColourspace("rgb16").png().toBuffer();
    expect((await sharp(src).metadata()).depth).toBe("ushort");
    const info = await inspectImage(src);
    expect((await sharp(info.bytes).metadata()).depth).toBe("uchar");
  });
});
