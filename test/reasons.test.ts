import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decide } from "../src/quality.js";
import { REASONS, renderReasonsMarkdown } from "../src/reasons.js";
import { cleanVision, goodMetrics } from "./fakes.js";

describe("reasons list", () => {
  it("docs/rejection-reasons.md is up to date (run `npm run docs:reasons`)", () => {
    expect(readFileSync(new URL("../docs/rejection-reasons.md", import.meta.url), "utf8")).toBe(renderReasonsMarkdown());
  });

  it("every code the verdict logic emits is in the list with the same outcome", () => {
    const flag = { present: true, confidence: 0.99, where: "corner", detail: "x" };
    const everything = decide(
      {
        width: 1024,
        height: 1536,
        metrics: goodMetrics(1024, 1536, {
          transparent_fraction: 0.5,
          blockiness: 3,
          blur: { sharpest_quartile: 0.9, median: 0.9, tiles_scored: 16 },
          borders: { top: 0.1, bottom: 0.1, left: 0, right: 0, px: { top: 150, bottom: 150, left: 0, right: 0 } },
        }),
        vision: cleanVision({
          misspellings: [{ found: "a", expected: "b", where: "c" }],
          ai_defects: [{ kind: "face", where: "w", severity: "severe", detail: "d" }],
          is_screenshot: flag,
          subject_cut_off: flag,
        }),
      },
      [],
    );
    const policy = decide(
      {
        width: 1024, height: 1536, metrics: goodMetrics(1024, 1536),
        moderation: { flagged: true, categories: ["x"] },
        vision: cleanVision({ watermark: flag, signature: flag, logo_or_brand: flag, real_person: flag, copyrighted_character: flag }),
      },
      [],
    );
    const tiny = decide({ width: 400, height: 400, metrics: goodMetrics(400, 400) }, []);
    const limited = decide({ width: 1024, height: 1024, metrics: goodMetrics(1024, 1024) }, []);

    for (const r of everything.reasons) expect(REASONS[r.code].outcome).toBe("fix_needed");
    for (const r of policy.reasons) expect(REASONS[r.code].outcome).toBe("reject");
    expect(REASONS[tiny.reasons[0]!.code].outcome).toBe("fix_needed");
    expect(limited.reasons.map((r) => REASONS[r.code].outcome).sort()).toEqual(["size_blocked", "warning"]);
    expect(new Set([...everything.reasons, ...policy.reasons].map((r) => r.code)).size).toBe(14);
  });
});
