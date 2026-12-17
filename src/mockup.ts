/**
 * Phase 1 mockup: the actual crop inside a frame of the chosen colour, with a mat.
 * Phase 3 composites this onto licensed room photos.
 */
import sharp from "sharp";
import type { Frame, PrintSize } from "./catalog.js";
import { orientationOf, printInches } from "./resolution.js";
import type { Crop } from "./store.js";

export interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Pixel rectangle of the source image that the print shows. */
export function cropRect(imgW: number, imgH: number, size: PrintSize, crop: Crop): CropRect {
  const { w, h } = printInches(size, orientationOf(imgW, imgH));
  const aspect = w / h;
  // Largest window with the frame's aspect that fits the image, then zoom.
  let cw = imgW;
  let ch = imgW / aspect;
  if (ch > imgH) {
    ch = imgH;
    cw = imgH * aspect;
  }
  cw /= crop.scale;
  ch /= crop.scale;
  const left = clamp(crop.x * imgW - cw / 2, 0, imgW - cw);
  const top = clamp(crop.y * imgH - ch / 2, 0, imgH - ch);
  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.max(1, Math.min(imgW - Math.round(left), Math.round(cw))),
    height: Math.max(1, Math.min(imgH - Math.round(top), Math.round(ch))),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

const FRAME_RGB: Record<Frame, { r: number; g: number; b: number }> = {
  black: { r: 24, g: 24, b: 24 },
  white: { r: 244, g: 244, b: 240 },
};

export async function renderMockup(
  bytes: Buffer,
  imgW: number,
  imgH: number,
  size: PrintSize,
  frame: Frame,
  crop: Crop,
): Promise<Buffer> {
  const rect = cropRect(imgW, imgH, size, crop);
  const longSide = 720;
  const art = sharp(bytes)
    .rotate() // honour EXIF orientation
    .extract(rect)
    .resize({ width: longSide, height: longSide, fit: "inside" })
    .flatten({ background: "#ffffff" });
  const mat = Math.round(longSide * 0.06);
  const border = Math.round(longSide * 0.035);
  const matted = await art
    .extend({ top: mat, bottom: mat, left: mat, right: mat, background: "#fbfbf8" })
    .png()
    .toBuffer();
  return sharp(matted)
    .extend({ top: border, bottom: border, left: border, right: border, background: FRAME_RGB[frame] })
    .png()
    .toBuffer();
}
