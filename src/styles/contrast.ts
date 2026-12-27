/**
 * Contrast of the theme's colors, as WCAG measures it (ANG-240). Pure; no alias imports
 * (unit-tested in Node against `globals.css`).
 */

/** Linear-light sRGB plus how opaque it is. */
export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

const clamp = (x: number): number => Math.min(1, Math.max(0, x));

/** `oklch(L C H)` or `oklch(L C H / A%)`, the only form the theme's tokens use. */
export function parseColor(text: string): Color {
  const match = /^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(
    text.trim(),
  );
  if (!match) throw new Error(`Not an oklch color: ${text}`);
  const [, lightness = "0", chroma = "0", hue = "0", alpha] = match;
  const number = (value: string): number =>
    value.endsWith("%") ? Number(value.slice(0, -1)) / 100 : Number(value);
  const L = number(lightness);
  const C = Number(chroma);
  const h = (Number(hue) * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: alpha === undefined ? 1 : number(alpha),
  };
}

const encode = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const decode = (x: number): number => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

/** `top` painted over an opaque `bottom`, mixed the way a browser does it (in encoded sRGB). */
export function over(top: Color, bottom: Color, opacity = top.a): Color {
  const mix = (t: number, u: number): number =>
    decode(encode(t) * opacity + encode(u) * (1 - opacity));
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

const luminance = (c: Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** The WCAG ratio, from 1 (the same) to 21 (black on white). */
export function contrast(a: Color, b: Color): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** The custom properties of every rule whose selector is exactly `selector`, later ones winning. */
export function tokensOf(css: string, selector: string): Map<string, string> {
  const tokens = new Map<string, string>();
  const rules = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/(?<=^|\n)([^{}\n]+?)\s*\{([^{}]*)\}/g);
  for (const [, name = "", body = ""] of rules) {
    if (name.trim() !== selector) continue;
    for (const [, key = "", value = ""] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      tokens.set(key, value.trim());
    }
  }
  return tokens;
}
