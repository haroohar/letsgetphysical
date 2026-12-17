import { describe, expect, it } from "vitest";
import { assessSizes } from "../src/resolution.js";

describe("resolution rule", () => {
  it("matches the PRD example: 1024 × 1536 portrait reaches ~52 PPI at 50 × 70 cm, the largest size", () => {
    const sizes = assessSizes(1024, 1536);
    const largest = sizes.find((s) => s.sku.endsWith("50x70"))!;
    expect(largest.orientation).toBe("portrait");
    expect(largest.sourcePpi).toBeCloseTo(52, 0);
    expect(sizes.every((s) => s.allowed)).toBe(true);
  });

  it("blocks sizes below 50 PPI with a reason", () => {
    // A square image cropped to fill 50 × 70 cm keeps only 1024 px across 70 cm: ~37 PPI.
    const square = assessSizes(1024, 1024);
    expect(square.filter((s) => s.allowed).map((s) => s.sku)).toEqual(["STUB-FRA-30x40", "STUB-FRA-40x50"]);
    expect(square[2]!.sourcePpi).toBeCloseTo(37, 0);
    const small = assessSizes(500, 700);
    expect(small.filter((s) => s.allowed).map((s) => s.sku)).toEqual([]);
    expect(small[0]!.reason).toMatch(/pixels per inch/);
  });

  it("uses landscape orientation for wide images", () => {
    const s = assessSizes(1536, 1024).find((x) => x.sku.endsWith("50x70"))!;
    expect(s.orientation).toBe("landscape");
    expect(s.sourcePpi).toBeCloseTo(52, 0);
  });

  it("zooming in lowers the PPI and can block a size", () => {
    const s = assessSizes(1024, 1536, 1.2).find((x) => x.sku.endsWith("50x70"))!;
    expect(s.allowed).toBe(false);
  });
});
