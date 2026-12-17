/**
 * Every reason the server can refuse or limit an image, in one list.
 *
 * The gate reads its messages and fix prompts from here, and `ReasonCode` is the only
 * type a reason's `code` can have, so a new refusal can't be added without an entry.
 * docs/rejection-reasons.md is generated from this file (`npm run docs:reasons`), and a
 * test fails if it is out of date.
 */
import { THRESHOLDS as T } from "./thresholds.js";

/** What happens to the image. */
export type Outcome =
  | "reject" // refused, no workaround offered
  | "fix_needed" // refused until the user regenerates or uploads a better file
  | "size_blocked" // printable, but not at this size
  | "warning" // printable, the user is told something first
  | "ask_upload" // the image never arrived; the widget asks for an upload
  | "retry"; // the checks couldn't run, so nothing passes

export type Stage = "intake" | "resolution" | "metrics" | "semantic" | "preview" | "upscale";

export interface ReasonDef {
  outcome: Outcome;
  stage: Stage;
  /** What is checked and how. */
  check: string;
  /** When it triggers, with the current threshold values. */
  trigger: string;
  /** What the user is told. Text in <angle brackets> is filled in per image. */
  message: string;
  /** Regeneration prompt offered, if any. */
  fix: string | null;
  /** "live": runs today. "needs_openai_key": skipped in test mode without a key. "planned": not built yet. */
  status: "live" | "needs_openai_key" | "planned";
}

const policy = (k: keyof typeof T.policy) => `Vision model flags it with confidence ≥ ${T.policy[k]} (a borderline confidence counts as a failure)`;
const SHARPER = "Regenerate this image with crisp, sharp detail and the same composition.";

export const REASONS = {
  // ── Policy: reject, no workaround ─────────────────────────────────────────
  content_policy: {
    outcome: "reject", stage: "semantic", status: "needs_openai_key",
    check: "OpenAI Moderation API on the image (and the generating prompt, if given)",
    trigger: "Any moderation category flagged: sexual content, sexual content involving minors, violence, hate, self-harm and the rest",
    message: "We can't print this image because of our content policy.",
    fix: null,
  },
  watermark: {
    outcome: "reject", stage: "semantic", status: "needs_openai_key",
    check: "Vision model: visible watermark or stock-photo mark (Shutterstock, Getty, iStock, Adobe Stock…)",
    trigger: policy("watermark"),
    message: "The image carries a watermark, so it's likely someone else's work and we can't print it.",
    fix: null,
  },
  signature: {
    outcome: "reject", stage: "semantic", status: "needs_openai_key",
    check: "Vision model: painted or written artist signature or monogram",
    trigger: policy("signature"),
    message: "The image carries someone else's signature, so it's likely someone else's work and we can't print it.",
    fix: null,
  },
  logo_or_brand: {
    outcome: "reject", stage: "semantic", status: "needs_openai_key",
    check: "Vision model: a real company's logo, trademark or branded product (made-up signs don't count)",
    trigger: policy("logo_or_brand"),
    message: "We can't print characters, logos or real people we don't have rights to.",
    fix: null,
  },
  real_person: {
    outcome: "reject", stage: "semantic", status: "needs_openai_key",
    check: "Vision model: a recognisable, specific real person such as a celebrity (generic generated people don't count)",
    trigger: policy("real_person"),
    message: "We can't print characters, logos or real people we don't have rights to.",
    fix: null,
  },
  copyrighted_character: {
    outcome: "reject", stage: "semantic", status: "needs_openai_key",
    check: "Vision model: a recognisable character from films, games, comics or cartoons",
    trigger: policy("copyrighted_character"),
    message: "We can't print characters, logos or real people we don't have rights to.",
    fix: null,
  },

  // ── File problems at intake: fix needed ───────────────────────────────────
  unsupported_format: {
    outcome: "fix_needed", stage: "intake", status: "live",
    check: "Decoded file format",
    trigger: "Anything other than PNG, JPEG or WebP",
    message: "Only PNG, JPEG and WebP images can be printed.",
    fix: "Regenerate this as a single still PNG image.",
  },
  animated: {
    outcome: "fix_needed", stage: "intake", status: "live",
    check: "Number of frames in the file",
    trigger: "More than one frame",
    message: "Animated images can't be printed. Use a still image.",
    fix: "Regenerate this as a single still PNG image.",
  },
  undecodable: {
    outcome: "fix_needed", stage: "intake", status: "live",
    check: "Decoding the file",
    trigger: "The file doesn't decode, or has no dimensions",
    message: "The file couldn't be read as an image.",
    fix: null,
  },
  too_large: {
    outcome: "fix_needed", stage: "intake", status: "live",
    check: "File size while downloading",
    trigger: "Over 25 MB",
    message: "The image is larger than the 25 MB limit.",
    fix: null,
  },

  // ── Resolution ────────────────────────────────────────────────────────────
  too_few_pixels: {
    outcome: "fix_needed", stage: "resolution", status: "live",
    check: "Pixels per inch after cropping to fill each frame",
    trigger: `Under ${T.resolution.minSourcePpi} PPI at every size we sell (or over ${T.resolution.maxUpscale}× upscale needed to reach ${T.resolution.targetDpi} DPI)`,
    message: "At <width> × <height> px the image is too small for our smallest print (<size>). Ask ChatGPT for the largest version, or a different aspect ratio.",
    fix: "Regenerate this exact image at the largest size you can, keeping the composition the same.",
  },
  size_limited: {
    outcome: "size_blocked", stage: "resolution", status: "live",
    check: "Pixels per inch at one size",
    trigger: `Under ${T.resolution.minSourcePpi} PPI at that size; the size is hidden, smaller ones stay available`,
    message: "<size>: Only <n> pixels per inch at <size>; at least 50 are needed for a sharp print.",
    fix: null,
  },
  zoom_too_far: {
    outcome: "size_blocked", stage: "preview", status: "live",
    check: "Pixels per inch at the chosen size after the user zooms the crop",
    trigger: `Zoomed crop drops under ${T.resolution.minSourcePpi} PPI`,
    message: "<size> isn't available for this image at this zoom: <reason>",
    fix: null,
  },

  // ── Technical metrics (Python worker): fix needed ─────────────────────────
  blurry: {
    outcome: "fix_needed", stage: "metrics", status: "live",
    check: "Edge-only Crété-Roffet blur score on the sharpest quarter of 16 tiles",
    trigger: `Score > ${T.maxBlur}, or no measurable edges anywhere in a non-blank image`,
    message: "The image looks soft or out of focus, so it would print blurry. Regenerate it, or upload the original file.",
    fix: SHARPER,
  },
  jpeg_artifacts: {
    outcome: "fix_needed", stage: "metrics", status: "live",
    check: "Gradient strength on the 8 px JPEG grid compared with elsewhere",
    trigger: `Ratio > ${T.maxBlockiness}`,
    message: "The image looks heavily compressed, with visible blocks. Upload the original file, or regenerate it.",
    fix: "Regenerate this image at full quality with the same composition.",
  },
  transparency: {
    outcome: "fix_needed", stage: "metrics", status: "live",
    check: "Alpha channel",
    trigger: `More than ${T.maxTransparentFraction * 100}% of pixels not fully opaque`,
    message: "The image has a transparent background, which would print as blank paper.",
    fix: "Regenerate this image with a solid, opaque background filling the whole canvas.",
  },
  near_blank: {
    outcome: "fix_needed", stage: "metrics", status: "live",
    check: "Grey-level spread",
    trigger: `Standard deviation ≤ ${T.nearBlank.maxGrayStd} and 1st–99th percentile range ≤ ${T.nearBlank.maxDynamicRange}`,
    message: "The image is almost blank, so there's nothing to print.",
    fix: "Regenerate the image with a full, detailed scene.",
  },
  letterbox: {
    outcome: "fix_needed", stage: "metrics", status: "live",
    check: "Depth of flat, uniform bands at each edge",
    trigger: `Bars ≥ ${T.letterbox.minBar * 100}% deep on two opposite edges, other edges ≤ ${T.letterbox.maxOther * 100}%. A trimmed version is offered as an alternative`,
    message: "The image has empty bars at the <top and bottom | left and right>, which would print as blank stripes.",
    fix: "Regenerate the image so the scene fills the whole canvas, with no empty bars at the edges.",
  },

  // ── Semantic quality (vision model): fix needed ───────────────────────────
  garbled_text: {
    outcome: "fix_needed", stage: "semantic", status: "needs_openai_key",
    check: "Vision model transcribes all text and compares it with the generating prompt",
    trigger: "Any misspelt or garbled word, or text that doesn't match what was asked for",
    message: "The text at <where> reads '<found>' instead of '<expected>'.",
    fix: "Same image, but the text at <where> reads exactly '<expected>'.",
  },
  ai_defect: {
    outcome: "fix_needed", stage: "semantic", status: "needs_openai_key",
    check: "Vision model on the full image and zoomed tiles: hands, faces, bodies, geometry, merging objects",
    trigger: `A defect of severity "${T.quality.minDefectSeverity}" or worse (minor ones pass)`,
    message: "<defect> (<where>).",
    fix: "<vision model's prompt for the same image with the defect fixed>",
  },
  screenshot: {
    outcome: "fix_needed", stage: "semantic", status: "needs_openai_key",
    check: "Vision model: screenshot, chat or app UI, browser chrome, or a photo of a screen",
    trigger: `Confidence ≥ ${T.quality.is_screenshot}`,
    message: "This looks like a screenshot or a photo of a screen. Use the original image file instead.",
    fix: null,
  },
  subject_cut_off: {
    outcome: "fix_needed", stage: "semantic", status: "needs_openai_key",
    check: "Vision model: main subject cut off awkwardly at an edge",
    trigger: `Confidence ≥ ${T.quality.subject_cut_off}`,
    message: "The main subject is cut off at the edge (<where>).",
    fix: "Regenerate the image with more space around the main subject so nothing is cut off at the edges.",
  },

  // ── Warnings: printable ───────────────────────────────────────────────────
  big_crop: {
    outcome: "warning", stage: "resolution", status: "live",
    check: "Share of the image lost when cropping to the closest-shaped frame",
    trigger: `|ln(1 − loss)| > ${T.maxAspectDistance} (about 18% or more cropped, e.g. square images)`,
    message: "The image's shape differs from our frames, so about <n>% of it will be cropped. Check the crop in the preview.",
    fix: null,
  },

  // ── Not a verdict: the image never arrived, or checks couldn't run ────────
  download_failed: {
    outcome: "ask_upload", stage: "intake", status: "live",
    check: "Downloading the image from ChatGPT's file URL",
    trigger: "Network error, timeout (20 s) or a non-200 response",
    message: "We couldn't download the image from ChatGPT. Tap \"Add image\" to upload it.",
    fix: null,
  },
  bad_url: {
    outcome: "ask_upload", stage: "intake", status: "live",
    check: "The file URL",
    trigger: "Not a valid https URL, or a host outside ALLOWED_IMAGE_HOSTS",
    message: "The image link must use https. Tap \"Add image\" to upload it.",
    fix: null,
  },
  checks_unavailable: {
    outcome: "retry", stage: "metrics", status: "live",
    check: "Whether the metrics worker and OpenAI answered",
    trigger: "Any stage fails to run; the image is never passed unchecked",
    message: "We couldn't finish checking the image just now. Please try again in a minute.",
    fix: null,
  },

  // ── Planned ───────────────────────────────────────────────────────────────
  upscale_artifacts: {
    outcome: "size_blocked", stage: "upscale", status: "planned",
    check: "Phase 3: SSIM between the downscaled upscale and the original, plus a vision pass on upscaled tiles",
    trigger: "Low SSIM or new artefacts at a size; the next size down is offered",
    message: "Upscaling to <size> would change the image, so that size isn't available.",
    fix: null,
  },
} as const satisfies Record<string, ReasonDef>;

export type ReasonCode = keyof typeof REASONS;

const OUTCOME_ORDER: Outcome[] = ["reject", "fix_needed", "size_blocked", "warning", "ask_upload", "retry"];
const OUTCOME_TITLE: Record<Outcome, string> = {
  reject: "Rejected, no workaround",
  fix_needed: "Fix needed before printing",
  size_blocked: "Size not offered",
  warning: "Printable, with a warning",
  ask_upload: "Image didn't arrive: ask for an upload",
  retry: "Checks couldn't run: refuse and retry",
};
const STATUS_LABEL = { live: "Live", needs_openai_key: "Needs OpenAI key", planned: "Planned (phase 3)" } as const;

export function renderReasonsMarkdown(): string {
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const entries = Object.entries(REASONS) as [ReasonCode, ReasonDef][];
  const lines = [
    "# Reasons we refuse or limit an image",
    "",
    "<!-- Generated from src/reasons.ts by `npm run docs:reasons`. Do not edit by hand. -->",
    "",
    `Every reason the print server can refuse an image, block a size or warn the user, with the thresholds in force (\`${T.version}\`). ${entries.length} reasons in total.`,
    "",
    "Text in angle brackets is filled in per image. \"Needs OpenAI key\" checks are skipped in test mode when no key is set; live mode won't start without one.",
  ];
  for (const outcome of OUTCOME_ORDER) {
    const group = entries.filter(([, r]) => r.outcome === outcome);
    if (!group.length) continue;
    lines.push("", `## ${OUTCOME_TITLE[outcome]}`, "", "| Code | Check | Triggers when | User is told | Fix offered | Status |", "| --- | --- | --- | --- | --- | --- |");
    for (const [code, r] of group) {
      lines.push(`| \`${code}\` | ${esc(r.check)} | ${esc(r.trigger)} | ${esc(r.message)} | ${r.fix ? esc(r.fix) : "–"} | ${STATUS_LABEL[r.status]} |`);
    }
  }
  return lines.join("\n") + "\n";
}
