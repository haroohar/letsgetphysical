/**
 * Resolution rule (PRD: Quality bar → Resolution rule).
 *
 * A size is offered only if, after cropping the image to fill the frame:
 *  - the original has at least MIN_SOURCE_PPI pixels per inch, and
 *  - upscaling by at most MAX_UPSCALE reaches TARGET_DPI.
 */
import { SIZES, type PrintSize } from "./catalog.js";
import { THRESHOLDS } from "./thresholds.js";

export const MIN_SOURCE_PPI = THRESHOLDS.resolution.minSourcePpi;
export const TARGET_DPI = THRESHOLDS.resolution.targetDpi;
export const MAX_UPSCALE = THRESHOLDS.resolution.maxUpscale;
const CM_PER_INCH = 2.54;

export type Orientation = "portrait" | "landscape";

export function orientationOf(width: number, height: number): Orientation {
  return width > height ? "landscape" : "portrait";
}

/** Print dimensions in inches for a size in the image's orientation. */
export function printInches(size: PrintSize, orientation: Orientation) {
  const short = size.shortCm / CM_PER_INCH;
  const long = size.longCm / CM_PER_INCH;
  return orientation === "portrait" ? { w: short, h: long } : { w: long, h: short };
}

/**
 * Source pixels per inch when the image is scaled to cover the print area
 * (the overflow is cropped). `cropScale` > 1 means the user zoomed in.
 */
export function sourcePpi(width: number, height: number, size: PrintSize, cropScale = 1): number {
  const { w, h } = printInches(size, orientationOf(width, height));
  return Math.min(width / w, height / h) / cropScale;
}

export interface SizeAssessment {
  sku: string;
  label: string;
  orientation: Orientation;
  sourcePpi: number;
  upscaleFactor: number;
  allowed: boolean;
  reason?: string;
}

export function assessSizes(width: number, height: number, cropScale = 1): SizeAssessment[] {
  const orientation = orientationOf(width, height);
  return SIZES.map((size) => {
    const ppi = sourcePpi(width, height, size, cropScale);
    const upscaleFactor = Math.max(1, TARGET_DPI / ppi);
    let reason: string | undefined;
    if (ppi < MIN_SOURCE_PPI) {
      reason = `Only ${ppi.toFixed(0)} pixels per inch at ${size.label}; at least ${MIN_SOURCE_PPI} are needed for a sharp print.`;
    } else if (upscaleFactor > MAX_UPSCALE) {
      reason = `Would need a ${upscaleFactor.toFixed(1)}× upscale to reach ${TARGET_DPI} DPI; the limit is ${MAX_UPSCALE}×.`;
    }
    return {
      sku: size.sku,
      label: size.label,
      orientation,
      sourcePpi: Math.round(ppi * 10) / 10,
      upscaleFactor: Math.round(upscaleFactor * 100) / 100,
      allowed: !reason,
      ...(reason ? { reason } : {}),
    };
  });
}
