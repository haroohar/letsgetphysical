/**
 * The quality gate (PRD: Quality-check pipeline implementation).
 *
 * Stages run cheapest first and stop at the first hard failure:
 *   1. intake (src/intake.ts)        format, size, decode, sRGB, C2PA
 *   2. technical metrics (worker)    pixels, blur, JPEG blockiness, borders, alpha, blank
 *   3. semantic review (OpenAI)      moderation + vision model on full image and tiles
 *   4. upscale and re-check          phase 3
 *
 * `decide` turns findings into a verdict and is pure, so the calibration set and unit
 * tests exercise exactly the logic production uses.
 */
import { findSize, SIZES } from "./catalog.js";
import type { ImageMetrics, MetricsClient } from "./metrics.js";
import { assessSizes, orientationOf, printInches, type SizeAssessment } from "./resolution.js";
import type { ModerationResult, ReviewContext, SemanticReviewer, VisionResult } from "./semantic.js";
import { THRESHOLDS } from "./thresholds.js";

export type Verdict = "pass" | "pass_with_limits" | "fix_needed" | "reject";

export interface Reason {
  code: string;
  where?: string;
  detail: string;
}

export interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface QualityResult {
  verdict: Verdict;
  reasons: Reason[];
  regeneration_prompt: string | null;
  sizes: SizeAssessment[];
  allowed_sizes: string[];
  /** Checks that did not run for this image (not built yet, or disabled). */
  checks_skipped: string[];
  /** When empty bars were found: the rectangle without them. */
  suggested_crop?: CropRect;
}

export interface Findings {
  width: number;
  height: number;
  metrics: ImageMetrics;
  moderation?: ModerationResult;
  vision?: VisionResult;
}

export const NOT_BUILT_YET = ["upscale_artifacts"];
export const SEMANTIC_CHECKS = ["moderation", "watermark_logo_person_character", "text_accuracy", "ai_defects", "screenshot", "subject_cut_off"];

const SEVERITY_RANK = { minor: 0, noticeable: 1, severe: 2 } as const;

type Classified = Reason & { kind: "reject" | "fix" | "limit"; prompt?: string };

/** Technical checks from the metrics worker. Every failure here is a fix. */
export function technicalReasons(f: Findings, t = THRESHOLDS): { reasons: Classified[]; crop?: CropRect } {
  const m = f.metrics;
  const out: Classified[] = [];
  let crop: CropRect | undefined;

  if (m.transparent_fraction > t.maxTransparentFraction) {
    out.push({
      kind: "fix",
      code: "transparency",
      detail: "The image has a transparent background, which would print as blank paper.",
      prompt: "Regenerate this image with a solid, opaque background filling the whole canvas.",
    });
  }

  const blank = m.gray_std <= t.nearBlank.maxGrayStd && m.dynamic_range <= t.nearBlank.maxDynamicRange;
  if (blank) {
    out.push({
      kind: "fix",
      code: "near_blank",
      detail: "The image is almost blank, so there's nothing to print.",
      prompt: "Regenerate the image with a full, detailed scene.",
    });
  } else {
    const blur = m.blur.sharpest_quartile;
    if (blur === null) {
      // Not blank, but no edges anywhere to measure: we can't confirm it will print sharp.
      out.push({
        kind: "fix",
        code: "blurry",
        detail: "The image has no sharp detail anywhere, so it would print soft. Regenerate it with crisp detail, or upload the original file.",
        prompt: "Regenerate this image with crisp, sharp detail and the same composition.",
      });
    } else if (blur > t.maxBlur) {
      out.push({
        kind: "fix",
        code: "blurry",
        detail: "The image looks soft or out of focus, so it would print blurry. Regenerate it, or upload the original file.",
        prompt: "Regenerate this image with crisp, sharp detail and the same composition.",
      });
    }
    if (m.blockiness > t.maxBlockiness) {
      out.push({
        kind: "fix",
        code: "jpeg_artifacts",
        detail: "The image looks heavily compressed, with visible blocks. Upload the original file, or regenerate it.",
        prompt: "Regenerate this image at full quality with the same composition.",
      });
    }
  }

  const b = m.borders;
  const lb = t.letterbox;
  const vertical = b.top >= lb.minBar && b.bottom >= lb.minBar && b.left <= lb.maxOther && b.right <= lb.maxOther;
  const horizontal = b.left >= lb.minBar && b.right >= lb.minBar && b.top <= lb.maxOther && b.bottom <= lb.maxOther;
  if (!blank && (vertical || horizontal)) {
    const px = b.px;
    crop = vertical
      ? { left: 0, top: px.top, width: f.width, height: f.height - px.top - px.bottom }
      : { left: px.left, top: 0, width: f.width - px.left - px.right, height: f.height };
    out.push({
      kind: "fix",
      code: "letterbox",
      where: vertical ? "top and bottom" : "left and right",
      detail: `The image has empty bars at the ${vertical ? "top and bottom" : "left and right"}, which would print as blank stripes.`,
      prompt: "Regenerate the image so the scene fills the whole canvas, with no empty bars at the edges.",
    });
  }
  return { reasons: out, ...(crop ? { crop } : {}) };
}

/** Policy checks: any of these rejects the image, with no workaround. */
export function policyReasons(f: Findings, t = THRESHOLDS): Classified[] {
  const out: Classified[] = [];
  if (f.moderation?.flagged) {
    out.push({ kind: "reject", code: "content_policy", detail: "We can't print this image because of our content policy." });
  }
  const v = f.vision;
  if (!v) return out;
  const hit = (k: keyof typeof t.policy) => v[k].present && v[k].confidence >= t.policy[k] ? v[k] : null;
  const wm = hit("watermark");
  if (wm) out.push({ kind: "reject", code: "watermark", ...(wm.where ? { where: wm.where } : {}), detail: "The image carries a watermark, so it's likely someone else's work and we can't print it." });
  const sig = hit("signature");
  if (sig) out.push({ kind: "reject", code: "signature", ...(sig.where ? { where: sig.where } : {}), detail: "The image carries someone else's signature, so it's likely someone else's work and we can't print it." });
  for (const k of ["logo_or_brand", "copyrighted_character", "real_person"] as const) {
    const h = hit(k);
    if (h) out.push({ kind: "reject", code: k, ...(h.where ? { where: h.where } : {}), detail: "We can't print characters, logos or real people we don't have rights to." });
  }
  return out;
}

/** Quality checks from the vision model: fixable by regenerating. */
export function visionQualityReasons(f: Findings, t = THRESHOLDS): Classified[] {
  const v = f.vision;
  if (!v) return [];
  const out: Classified[] = [];
  for (const m of v.misspellings) {
    out.push({
      kind: "fix",
      code: "garbled_text",
      where: m.where,
      detail: `The text at ${m.where} reads '${m.found}' instead of '${m.expected}'.`,
      prompt: `Same image, but the text at ${m.where} reads exactly '${m.expected}'.`,
    });
  }
  if (v.misspellings.length === 0 && v.text_matches_intent === false && v.text_found.length > 0) {
    out.push({
      kind: "fix",
      code: "garbled_text",
      where: v.text_found[0]!.where,
      detail: `The text in the image (${v.text_found.map((x) => `'${x.text}'`).join(", ")}) doesn't match what was asked for.`,
    });
  }
  const min = SEVERITY_RANK[t.quality.minDefectSeverity];
  for (const d of v.ai_defects.filter((d) => SEVERITY_RANK[d.severity] >= min)) {
    out.push({ kind: "fix", code: "ai_defect", where: d.where, detail: `${d.detail} (${d.where}).` });
  }
  if (v.is_screenshot.present && v.is_screenshot.confidence >= t.quality.is_screenshot) {
    out.push({
      kind: "fix",
      code: "screenshot",
      detail: "This looks like a screenshot or a photo of a screen. Use the original image file instead.",
    });
  }
  if (v.subject_cut_off.present && v.subject_cut_off.confidence >= t.quality.subject_cut_off) {
    out.push({
      kind: "fix",
      code: "subject_cut_off",
      ...(v.subject_cut_off.where ? { where: v.subject_cut_off.where } : {}),
      detail: `The main subject is cut off at the edge${v.subject_cut_off.where ? ` (${v.subject_cut_off.where})` : ""}.`,
      prompt: "Regenerate the image with more space around the main subject so nothing is cut off at the edges.",
    });
  }
  return out;
}

/** Fraction of the image lost when cropping to the closest-shaped frame. */
export function minCropLoss(width: number, height: number): number {
  const ratio = width / height;
  const orientation = orientationOf(width, height);
  let best = 1;
  for (const s of SIZES) {
    const { w, h } = printInches(s, orientation);
    const frame = w / h;
    best = Math.min(best, 1 - Math.min(ratio / frame, frame / ratio));
  }
  return best;
}

export function decide(f: Findings, checksSkipped: string[], t = THRESHOLDS): QualityResult {
  const sizes = assessSizes(f.width, f.height);
  const allowed = sizes.filter((s) => s.allowed).map((s) => s.sku);
  const tech = technicalReasons(f, t);
  const policy = policyReasons(f, t);
  const fixes: Classified[] = [...tech.reasons, ...visionQualityReasons(f, t)];

  if (allowed.length === 0) {
    fixes.unshift({
      kind: "fix",
      code: "too_few_pixels",
      detail: `At ${f.width} × ${f.height} px the image is too small for our smallest print (${findSize(SIZES[0]!.sku)!.label}). Ask ChatGPT for the largest version, or a different aspect ratio.`,
      prompt: "Regenerate this exact image at the largest size you can, keeping the composition the same.",
    });
  }

  const base = { sizes, checks_skipped: checksSkipped };
  const strip = (r: Classified): Reason => ({ code: r.code, ...(r.where ? { where: r.where } : {}), detail: r.detail });

  if (policy.length) {
    return { ...base, verdict: "reject", reasons: policy.map(strip), regeneration_prompt: null, allowed_sizes: [] };
  }
  if (fixes.length) {
    const semanticFix = fixes.some((r) => ["garbled_text", "ai_defect", "subject_cut_off"].includes(r.code));
    const prompt =
      (semanticFix && f.vision?.fix_prompt) ||
      [...new Set(fixes.map((r) => r.prompt).filter(Boolean))].join(" ") ||
      null;
    return {
      ...base,
      verdict: "fix_needed",
      reasons: fixes.map(strip),
      regeneration_prompt: prompt,
      allowed_sizes: [],
      ...(tech.crop ? { suggested_crop: tech.crop } : {}),
    };
  }

  const limits: Reason[] = sizes
    .filter((s) => !s.allowed)
    .map((s) => ({ code: "size_limited", detail: `${s.label}: ${s.reason}` }));
  const loss = minCropLoss(f.width, f.height);
  if (Math.abs(Math.log(1 - loss)) > t.maxAspectDistance) {
    limits.push({
      code: "big_crop",
      detail: `The image's shape differs from our frames, so about ${Math.round(loss * 100)}% of it will be cropped. Check the crop in the preview.`,
    });
  }
  return {
    ...base,
    verdict: limits.length ? "pass_with_limits" : "pass",
    reasons: limits,
    regeneration_prompt: null,
    allowed_sizes: allowed,
  };
}

export interface StageRecord {
  stage: "metrics" | "semantic";
  ms: number;
  result: unknown;
}

export interface GateOutcome {
  quality: QualityResult;
  stages: StageRecord[];
  versions: Record<string, string>;
}

export interface GateDeps {
  metrics: MetricsClient;
  semantic: SemanticReviewer | null;
}

/** Runs stages 2 and 3 on an intake-normalised PNG. Throws GateUnavailableError if a stage can't run. */
export async function runGate(png: Buffer, ctx: ReviewContext, deps: GateDeps): Promise<GateOutcome> {
  const stages: StageRecord[] = [];
  const versions: Record<string, string> = { thresholds: THRESHOLDS.version };

  let t0 = Date.now();
  const metrics = await deps.metrics.compute(png);
  stages.push({ stage: "metrics", ms: Date.now() - t0, result: metrics });
  versions.metrics = metrics.version;

  const skipped = [...NOT_BUILT_YET, ...(deps.semantic ? [] : SEMANTIC_CHECKS)];
  const findings: Findings = { width: metrics.width, height: metrics.height, metrics };

  // Hard technical failures stop the gate before the paid semantic review.
  const early = decide(findings, skipped);
  if (early.verdict === "fix_needed" || !deps.semantic) {
    return { quality: early, stages, versions };
  }

  t0 = Date.now();
  const [moderation, vision] = await Promise.all([deps.semantic.moderate(png, ctx), deps.semantic.review(png, ctx)]);
  stages.push({ stage: "semantic", ms: Date.now() - t0, result: { moderation, vision } });
  versions.moderation = deps.semantic.versions.moderation;
  versions.vision = deps.semantic.versions.vision;

  return { quality: decide({ ...findings, moderation, vision }, skipped), stages, versions };
}
