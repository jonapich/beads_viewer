import { describe, expect, it } from "vitest";
import { hashLabel, LABEL_HUES, labelClass, labelHue, systemKind } from "./label-color";

describe("labelHue", () => {
  it("is stable and inside the palette", () => {
    for (const l of ["health", "needs-bench", "campaign", "look", "", "é", "a".repeat(500)]) {
      const h = labelHue(l);
      expect(h).toBe(labelHue(l));
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(LABEL_HUES);
    }
  });

  it("hashes to a fixed value (a change recolors every label: do it on purpose)", () => {
    expect(hashLabel("")).toBe(0x811c9dc5);
    expect(hashLabel("a")).toBe(0xe40c292c);
  });

  it("spreads a set of typical labels over several hues", () => {
    const labels = ["health", "needs-bench", "campaign", "look", "bug", "docs", "perf", "ui", "api", "tests", "infra", "ux"];
    expect(new Set(labels.map(labelHue)).size).toBeGreaterThanOrEqual(6);
  });
});

describe("labelClass", () => {
  it("gives ordinary labels a hue class", () => {
    expect(labelClass("health")).toBe(`lc-${labelHue("health")}`);
  });

  it("keeps the dedicated look of the status and system labels", () => {
    expect(labelClass("needs-decision")).toBe("lc-need");
    expect(labelClass("needs-design")).toBe("lc-need");
    expect(labelClass("needs-playtest")).toBe("lc-need");
    expect(labelClass("needs-spec")).toBe("lc-need");
    expect(systemKind("needs-playtest")).toBe("need");
    expect(labelClass("needs-signoff")).toBe("lc-sign");
    expect(labelClass("close-candidate")).toBe("lc-cc");
    expect(systemKind("health")).toBe("");
  });
});

// ---- the palette in app.css stays readable in both themes

// The app tsconfig has no Node types and vitest turns a CSS import (even ?raw) into an empty module, so read the file directly.
// @ts-expect-error node:fs is not typed here
const { readFileSync } = (await import("node:fs")) as { readFileSync: (p: URL, enc: string) => string };
const css = readFileSync(new URL("../../app.css", import.meta.url), "utf8");

/** The [saturation, lightness] of `--lc-<name>: hsl(var(--lc-h) S% L%)` in the first capture group of `block`. */
function hsl(block: RegExp, name: "bg" | "fg"): [number, number] {
  const body = block.exec(css)?.[1] ?? "";
  const m = new RegExp(`--lc-${name}:\\s*hsl\\(var\\(--lc-h\\)\\s+(\\d+)%\\s+(\\d+)%\\)`).exec(body);
  if (!m) throw new Error(`no --lc-${name} in ${block}`);
  return [Number(m[1]), Number(m[2])];
}

function luminance(h: number, s: number, l: number): number {
  const sat = s / 100;
  const lig = l / 100;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    const c = lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(0) + 0.7152 * f(8) + 0.0722 * f(4);
}

function contrast(h: number, fg: [number, number], bg: [number, number]): number {
  const a = luminance(h, ...fg);
  const b = luminance(h, ...bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("palette contrast", () => {
  const lightBlock = /\.lc-11\s*\{\s*(--lc-bg[^}]*)\}/;
  const darkBlock = /:root\[data-theme="dark"\]\s+\.lc-11\s*\{([^}]*)\}/;

  it("defines every hue class", () => {
    for (let i = 0; i < LABEL_HUES; i++) expect(css).toMatch(new RegExp(`\\.lc-${i}\\s*\\{\\s*--lc-h:\\s*${i * 30};`));
  });

  for (const [theme, block] of [
    ["light", lightBlock],
    ["dark", darkBlock],
  ] as const) {
    it(`keeps the text above 4.5:1 for every hue (${theme})`, () => {
      const fg = hsl(block, "fg");
      const bg = hsl(block, "bg");
      for (let i = 0; i < LABEL_HUES; i++) expect(contrast(i * 30, fg, bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
