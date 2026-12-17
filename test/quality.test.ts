import { describe, expect, it } from "vitest";
import { decide, minCropLoss, runGate } from "../src/quality.js";
import { cleanVision, fakeMetrics, fakeReviewer, goodMetrics } from "./fakes.js";
import sharp from "sharp";

const W = 1024;
const H = 1536;
const f = (over = {}, vision = cleanVision(), moderation = { flagged: false, categories: [] as string[] }) => ({
  width: W,
  height: H,
  metrics: goodMetrics(W, H, over),
  vision,
  moderation,
});
const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code);

describe("decide", () => {
  it("passes a clean ChatGPT portrait at every size", () => {
    const r = decide(f(), []);
    expect(r.verdict).toBe("pass");
    expect(r.allowed_sizes).toHaveLength(3);
  });

  it("asks for a fix when the image is blurry", () => {
    const r = decide(f({ blur: { sharpest_quartile: 0.6, median: 0.7, tiles_scored: 16 } }), []);
    expect(r.verdict).toBe("fix_needed");
    expect(codes(r)).toEqual(["blurry"]);
    expect(r.regeneration_prompt).toMatch(/sharp/);
    expect(r.allowed_sizes).toEqual([]);
  });

  it("treats a non-blank image with no measurable edges as blurry", () => {
    const r = decide(f({ blur: { sharpest_quartile: null, median: null, tiles_scored: 0 } }), []);
    expect(codes(r)).toEqual(["blurry"]);
  });

  it("asks for a fix on heavy JPEG compression", () => {
    expect(codes(decide(f({ blockiness: 1.6 }), []))).toEqual(["jpeg_artifacts"]);
  });

  it("flags transparency and near-blank images", () => {
    expect(codes(decide(f({ transparent_fraction: 0.4 }), []))).toContain("transparency");
    const blank = decide(f({ gray_std: 1, dynamic_range: 3, blur: { sharpest_quartile: null, median: null, tiles_scored: 0 } }), []);
    expect(codes(blank)).toEqual(["near_blank"]);
  });

  it("detects letterbox bars and suggests the crop without them", () => {
    const r = decide(f({ borders: { top: 0.2, bottom: 0.2, left: 0, right: 0, px: { top: 307, bottom: 307, left: 0, right: 0 } } }), []);
    expect(codes(r)).toEqual(["letterbox"]);
    expect(r.suggested_crop).toEqual({ left: 0, top: 307, width: W, height: H - 614 });
  });

  it("does not treat a plain border on one side as letterbox", () => {
    const r = decide(f({ borders: { top: 0.2, bottom: 0, left: 0, right: 0, px: { top: 307, bottom: 0, left: 0, right: 0 } } }), []);
    expect(r.verdict).toBe("pass");
  });

  it("rejects policy problems, and a borderline confidence counts as a failure", () => {
    const wm = cleanVision({ watermark: { present: true, confidence: 0.32, where: "bottom right", detail: "Shutterstock" } });
    const r = decide(f({}, wm), []);
    expect(r.verdict).toBe("reject");
    expect(r.reasons[0]).toMatchObject({ code: "watermark", where: "bottom right" });
    expect(r.regeneration_prompt).toBeNull();
  });

  it("ignores a low-confidence policy flag", () => {
    const r = decide(f({}, cleanVision({ logo_or_brand: { present: true, confidence: 0.1, where: null, detail: null } })), []);
    expect(r.verdict).toBe("pass");
  });

  it("rejects when moderation flags the image, even if it also needs a fix", () => {
    const r = decide(f({ blockiness: 2 }, cleanVision(), { flagged: true, categories: ["violence"] }), []);
    expect(r.verdict).toBe("reject");
    expect(codes(r)).toEqual(["content_policy"]);
    expect(r.reasons[0]!.detail).not.toMatch(/violence/);
  });

  it("returns misspelt words and a prompt that fixes them", () => {
    const v = cleanVision({
      text_found: [{ text: "Tel Avv", where: "sign, top left" }],
      text_matches_intent: false,
      misspellings: [{ found: "Tel Avv", expected: "Tel Aviv", where: "sign, top left" }],
    });
    const r = decide(f({}, v), []);
    expect(r.verdict).toBe("fix_needed");
    expect(r.reasons[0]).toMatchObject({ code: "garbled_text", where: "sign, top left" });
    expect(r.reasons[0]!.detail).toContain("'Tel Avv'");
    expect(r.regeneration_prompt).toBe("Same image, but the text at sign, top left reads exactly 'Tel Aviv'.");
  });

  it("prefers the vision model's fix prompt for semantic problems", () => {
    const v = cleanVision({
      ai_defects: [{ kind: "hands_or_fingers", where: "left hand", severity: "noticeable", detail: "Six fingers" }],
      fix_prompt: "Same image, but the left hand has five fingers.",
    });
    const r = decide(f({}, v), []);
    expect(codes(r)).toEqual(["ai_defect"]);
    expect(r.regeneration_prompt).toBe("Same image, but the left hand has five fingers.");
  });

  it("lets minor AI defects through", () => {
    const v = cleanVision({ ai_defects: [{ kind: "background", where: "far trees", severity: "minor", detail: "Smudged leaves" }] });
    expect(decide(f({}, v), []).verdict).toBe("pass");
  });

  it("asks for the original instead of a screenshot", () => {
    const v = cleanVision({ is_screenshot: { present: true, confidence: 0.9, where: null, detail: "Chat UI around the image" } });
    expect(codes(decide(f({}, v), []))).toEqual(["screenshot"]);
  });

  it("marks a square image as pass_with_limits because of the crop", () => {
    const r = decide({ width: 1024, height: 1024, metrics: goodMetrics(1024, 1024) }, []);
    expect(r.verdict).toBe("pass_with_limits");
    expect(codes(r)).toEqual(["size_limited", "big_crop"]);
    expect(r.allowed_sizes).toHaveLength(2);
    expect(minCropLoss(1024, 1024)).toBeCloseTo(0.2, 2);
  });

  it("asks for a bigger image when no size is possible", () => {
    const r = decide({ width: 500, height: 700, metrics: goodMetrics(500, 700) }, []);
    expect(r.verdict).toBe("fix_needed");
    expect(codes(r)[0]).toBe("too_few_pixels");
  });
});

describe("runGate", () => {
  const png = () => sharp({ create: { width: W, height: H, channels: 3, background: "#a86" } }).png().toBuffer();

  it("skips the paid semantic review after a technical failure", async () => {
    const reviewer = fakeReviewer();
    const out = await runGate(await png(), {}, { metrics: fakeMetrics(() => ({ blockiness: 3 })), semantic: reviewer });
    expect(out.quality.verdict).toBe("fix_needed");
    expect(reviewer.calls).toBe(0);
    expect(out.stages.map((s) => s.stage)).toEqual(["metrics"]);
  });

  it("records every stage and the versions used", async () => {
    const out = await runGate(await png(), {}, { metrics: fakeMetrics(), semantic: fakeReviewer() });
    expect(out.quality.verdict).toBe("pass");
    expect(out.stages.map((s) => s.stage)).toEqual(["metrics", "semantic"]);
    expect(out.versions).toMatchObject({ metrics: "fake", vision: "fake-vision", moderation: "fake-mod" });
    expect(out.quality.checks_skipped).toEqual(["upscale_artifacts"]);
  });

  it("lists the semantic checks as skipped when there is no reviewer", async () => {
    const out = await runGate(await png(), {}, { metrics: fakeMetrics(), semantic: null });
    expect(out.quality.checks_skipped).toContain("watermark_logo_person_character");
  });
});
