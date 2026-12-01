import { describe, expect, it } from "vitest";
import { fitLabels } from "./label-fit";

const GAP = 4;
const MORE = 24;

describe("fitLabels", () => {
  it("shows nothing for no labels", () => {
    expect(fitLabels([], 300, GAP, MORE)).toBe(0);
  });

  it("shows every label when they all fit, without room for +N", () => {
    // 60 + 4 + 80 + 4 + 50 = 198
    expect(fitLabels([60, 80, 50], 198, GAP, MORE)).toBe(3);
    expect(fitLabels([60, 80, 50], 500, GAP, MORE)).toBe(3);
  });

  it("is not capped at two: a wide column takes many", () => {
    expect(fitLabels([40, 40, 40, 40, 40, 40], 1000, GAP, MORE)).toBe(6);
  });

  it("leaves room for the +N chip when something is dropped", () => {
    // All three need 198. With 197 the third goes: 60 + 4 + 80 + 4 + 24 = 172 <= 197.
    expect(fitLabels([60, 80, 50], 197, GAP, MORE)).toBe(2);
    // 60 + 4 + 80 = 144; +N needs 4 + 24 more = 172. At 171 the second goes too.
    expect(fitLabels([60, 80, 50], 171, GAP, MORE)).toBe(1);
    expect(fitLabels([60, 80, 50], 172, GAP, MORE)).toBe(2);
  });

  it("falls back to +N alone when not even the first label fits with it", () => {
    // 60 + 4 + 24 = 88 > 87
    expect(fitLabels([60, 80, 50], 87, GAP, MORE)).toBe(0);
    expect(fitLabels([60, 80, 50], 88, GAP, MORE)).toBe(1);
    expect(fitLabels([60, 80, 50], 0, GAP, MORE)).toBe(0);
  });

  it("never shows a chip after one that did not fit", () => {
    // The first is wide, the rest are tiny: the tiny ones must not jump the queue.
    expect(fitLabels([200, 10, 10], 100, GAP, MORE)).toBe(0);
  });

  it("is monotonic in the available width", () => {
    const widths = [50, 70, 30, 90, 40];
    let last = 0;
    for (let w = 0; w <= 400; w += 5) {
      const k = fitLabels(widths, w, GAP, MORE);
      expect(k).toBeGreaterThanOrEqual(last);
      last = k;
    }
    expect(last).toBe(widths.length);
  });
});
