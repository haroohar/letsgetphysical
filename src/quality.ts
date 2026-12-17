/**
 * Verdict logic (PRD: Quality-check pipeline → Turning results into a verdict).
 *
 * Phase 1 runs the real resolution rule only. Technical metrics (stage 2), semantic
 * review (stage 3) and upscale re-checks (stage 4) are stubbed as "not run" and land
 * in phase 2; `stubbed_checks` in the result makes that explicit.
 */
import { assessSizes, type SizeAssessment } from "./resolution.js";

export type Verdict = "pass" | "pass_with_limits" | "fix_needed" | "reject";

export interface Reason {
  code: string;
  where?: string;
  detail: string;
}

export interface QualityResult {
  verdict: Verdict;
  reasons: Reason[];
  regeneration_prompt: string | null;
  sizes: SizeAssessment[];
  allowed_sizes: string[];
  stubbed_checks: string[];
}

export const STUBBED_CHECKS = [
  "sharpness_and_compression",
  "transparency_and_blank",
  "borders_and_letterbox",
  "moderation",
  "watermark_logo_person_character",
  "text_accuracy",
  "ai_defects",
  "screenshot",
  "upscale_artifacts",
];

export function evaluate(width: number, height: number): QualityResult {
  const sizes = assessSizes(width, height);
  const allowed = sizes.filter((s) => s.allowed).map((s) => s.sku);

  if (allowed.length === 0) {
    return {
      verdict: "fix_needed",
      reasons: [
        {
          code: "too_few_pixels",
          detail: `At ${width} × ${height} px the image is too small for our smallest print (${sizes[0]?.label}).`,
        },
      ],
      regeneration_prompt:
        "Regenerate this exact image at the largest size you can, keeping the composition the same.",
      sizes,
      allowed_sizes: [],
      stubbed_checks: STUBBED_CHECKS,
    };
  }

  const limited = allowed.length < sizes.length;
  return {
    verdict: limited ? "pass_with_limits" : "pass",
    reasons: limited
      ? sizes
          .filter((s) => !s.allowed)
          .map((s) => ({ code: "size_limited", detail: `${s.label}: ${s.reason}` }))
      : [],
    regeneration_prompt: null,
    sizes,
    allowed_sizes: allowed,
    stubbed_checks: STUBBED_CHECKS,
  };
}
