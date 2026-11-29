/**
 * Label chip colors (beads-c2o.83): a fixed palette of hues, one picked per label by hashing its
 * text, so a label keeps its color across views and reloads. The palette is the `.lc-0` ...
 * `.lc-11` classes in app.css (CSP: no style attributes, so the color lives in a class).
 * Adding or removing a hue changes which label gets which color, which is accepted.
 */
import { AWAITING_LABELS } from "./model";

/** How many `.lc-N` hue classes app.css defines. */
export const LABEL_HUES = 12;

/** Status and system labels with a meaning of their own keep a dedicated look (`.lc-need` ...). */
const SYSTEM: Readonly<Record<string, string>> = {
  ...Object.fromEntries(AWAITING_LABELS.map((l) => [l, "need"])),
  "needs-signoff": "sign",
  "close-candidate": "cc",
};

/** FNV-1a over the UTF-16 code units: small, stable and well spread over short strings. */
export function hashLabel(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The hue slot (0..LABEL_HUES-1) of a label. */
export function labelHue(label: string): number {
  return hashLabel(label) % LABEL_HUES;
}

/** The system look of a label ("need", "sign" or "cc"), or "" when it is an ordinary label. */
export function systemKind(label: string): "need" | "sign" | "cc" | "" {
  return (SYSTEM[label] as "need" | "sign" | "cc" | undefined) ?? "";
}

/** The class that colors a label chip: its system look, else its hashed hue. */
export function labelClass(label: string): string {
  const kind = systemKind(label);
  return kind !== "" ? `lc-${kind}` : `lc-${labelHue(label)}`;
}
