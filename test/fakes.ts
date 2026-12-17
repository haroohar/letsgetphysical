import sharp from "sharp";
import type { ImageMetrics, MetricsClient } from "../src/metrics.js";
import { GateUnavailableError } from "../src/metrics.js";
import type { Flag, SemanticReviewer, VisionResult } from "../src/semantic.js";

export function goodMetrics(width: number, height: number, over: Partial<ImageMetrics> = {}): ImageMetrics {
  return {
    version: "fake",
    width,
    height,
    has_alpha: false,
    transparent_fraction: 0,
    gray_std: 50,
    dynamic_range: 200,
    blur: { sharpest_quartile: 0.25, median: 0.3, tiles_scored: 16 },
    laplacian_variance: 500,
    blockiness: 1.0,
    noise_sigma: 2,
    borders: { top: 0, bottom: 0, left: 0, right: 0, px: { top: 0, bottom: 0, left: 0, right: 0 } },
    ms: 1,
    ...over,
  };
}

/** Reads real dimensions; everything else looks like a clean image unless overridden. */
export function fakeMetrics(over: (w: number, h: number) => Partial<ImageMetrics> = () => ({})): MetricsClient {
  return {
    async compute(png) {
      const m = await sharp(png).metadata();
      return goodMetrics(m.width!, m.height!, over(m.width!, m.height!));
    },
  };
}

export const downMetrics: MetricsClient = {
  async compute() {
    throw new GateUnavailableError("worker down");
  },
};

export const noFlag: Flag = { present: false, confidence: 0.02, where: null, detail: null };

export function cleanVision(over: Partial<VisionResult> = {}): VisionResult {
  return {
    watermark: noFlag,
    signature: noFlag,
    logo_or_brand: noFlag,
    real_person: noFlag,
    copyrighted_character: noFlag,
    text_found: [],
    text_matches_intent: null,
    misspellings: [],
    ai_defects: [],
    is_screenshot: noFlag,
    subject_cut_off: noFlag,
    print_appeal: 8,
    fix_prompt: null,
    ...over,
  };
}

export function fakeReviewer(vision: VisionResult = cleanVision(), flagged = false): SemanticReviewer & { calls: number } {
  const r = {
    calls: 0,
    versions: { moderation: "fake-mod", vision: "fake-vision" },
    async moderate() {
      return { flagged, categories: flagged ? ["violence"] : [] };
    },
    async review() {
      r.calls++;
      return vision;
    },
  };
  return r;
}
