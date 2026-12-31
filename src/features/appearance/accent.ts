/**
 * The accent color of macOS as the app uses it (ANG-224): its hue and how strong it is, never how
 * light it is. The app's own lightness keeps text readable, whatever was picked: the yellow of
 * macOS under white letters would not be. Pure; no alias imports (unit-tested in Node).
 */

export interface AccentTone {
  hue: number;
  chroma: number;
}

/** As strong as the app's own accent; more than this glows on a dark panel. */
export const STRONGEST = 0.145;

const linear = (x: number): number => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

/** The tone of `#rrggbb`, or `null` for anything else. */
export function toneOf(hex: string): AccentTone | null {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!parts) return null;
  const [r, g, b] = parts.slice(1).map((part) => linear(parseInt(part, 16) / 255)) as [
    number,
    number,
    number,
  ];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const chroma = Math.hypot(x, y);
  // Gray (Graphite) has no hue: what is left of it is rounding.
  if (chroma < 0.02) return { hue: 0, chroma: 0 };
  const hue = (Math.atan2(y, x) * 180) / Math.PI;
  return {
    hue: Math.round((hue < 0 ? hue + 360 : hue) * 10) / 10,
    chroma: Math.round(Math.min(chroma, STRONGEST) * 1000) / 1000,
  };
}
