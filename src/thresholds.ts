/**
 * Every quality-gate threshold in one place (PRD: Quality bar and pushback rules).
 * Change these only together with a calibration run (`npm run calibrate`); the
 * version is stored with every verdict so old decisions can be re-run.
 *
 * Starting values were set against the synthetic calibration set. They are confirmed
 * with real ChatGPT images and, after go-live approval, real test prints.
 */
export const THRESHOLDS = {
  version: "t1-2026-12-17",

  resolution: {
    /** Pixels per inch the original must have at a size (before upscaling). */
    minSourcePpi: 50,
    /** DPI the print file must reach after upscaling. */
    targetDpi: 150,
    maxUpscale: 4,
  },

  /** Share of pixels that may be (partly) transparent. */
  maxTransparentFraction: 0.01,

  /** An image this flat is treated as blank. */
  nearBlank: { maxGrayStd: 6, maxDynamicRange: 24 },

  /**
   * Crété-Roffet blur of the sharpest quarter of tiles, edges only (0 sharp, 1 very blurred).
   * Synthetic set: good images ≤ 0.461, blurred or upscaled images ≥ 0.487. The gap is
   * narrow; real ChatGPT images in calibration/real must confirm it.
   * A non-blank image with no measurable edges at all is treated as blurry.
   */
  maxBlur: 0.475,

  /** JPEG grid gradient ratio; ~1.0 is clean, quality-90 JPEGs reach ~1.25. */
  maxBlockiness: 1.5,

  /** Bars on two opposite edges at least this deep, with the other edges clean. */
  letterbox: { minBar: 0.03, maxOther: 0.005 },

  /** |ln(image ratio / frame ratio)| above this for every frame means a big crop. */
  maxAspectDistance: 0.2,

  /**
   * Policy flags from the vision model reject at or above these confidences.
   * They are deliberately low: a borderline confidence counts as a failure.
   */
  policy: {
    watermark: 0.3,
    signature: 0.3,
    logo_or_brand: 0.35,
    real_person: 0.35,
    copyrighted_character: 0.3,
  },

  /** Quality flags from the vision model ask for a fix at or above these confidences. */
  quality: {
    is_screenshot: 0.4,
    subject_cut_off: 0.5,
    /** AI defects at this severity or worse need a fix. */
    minDefectSeverity: "noticeable" as "minor" | "noticeable" | "severe",
  },
} as const;
