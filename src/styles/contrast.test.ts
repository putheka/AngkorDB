/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { contrast, over, parseColor, tokensOf, type Color } from "./contrast.ts";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
const THEMES = ["default", "ocean", "warm", "mono"];
/** What WCAG asks of text, and of icons and focus rings. */
const TEXT = 4.5;
const GRAPHIC = 3;

function palette(mode: "light" | "dark", theme: string): (name: string) => Color {
  const tokens = tokensOf(css, ":root");
  const layers = [
    mode === "dark" ? ".dark" : null,
    theme === "default" ? null : `:root[data-editor-theme="${theme}"]`,
    theme === "default" || mode === "light" ? null : `:root.dark[data-editor-theme="${theme}"]`,
  ];
  for (const selector of layers) {
    if (selector === null) continue;
    const layer = tokensOf(css, selector);
    assert.ok(layer.size > 0, `no rule ${selector} in globals.css`);
    for (const [key, value] of layer) tokens.set(key, value);
  }
  return (name) => {
    const value = tokens.get(`--${name}`);
    assert.ok(value, `no token --${name}`);
    return parseColor(value);
  };
}

/** Fails with every pair that is too weak, and by how much. */
function check(pairs: [name: string, text: Color, back: Color, least: number][]): void {
  const weak = pairs
    .filter(([, text, back, least]) => contrast(over(text, back), back) < least)
    .map(
      ([name, text, back, least]) =>
        `${name}: ${contrast(over(text, back), back).toFixed(2)}, needs ${least}`,
    );
  assert.deepEqual(weak, []);
}

test("the math matches known ratios", () => {
  const white = parseColor("oklch(1 0 0)");
  const black = parseColor("oklch(0 0 0)");
  assert.equal(Math.round(contrast(white, black)), 21);
  assert.equal(contrast(white, white), 1);
  // Half-black over white is mid gray (#808080), about 4 against white.
  assert.equal(contrast(over(black, white, 0.5), white).toFixed(1), "4.0");
});

for (const mode of ["light", "dark"] as const) {
  test(`${mode}: text can be read on every surface`, () => {
    const color = palette(mode, "default");
    const pairs: [string, Color, Color, number][] = [];
    for (const surface of ["background", "card", "popover", "sidebar", "grid-stripe"]) {
      pairs.push([`foreground on ${surface}`, color("foreground"), color(surface), TEXT]);
      pairs.push([`muted text on ${surface}`, color("muted-foreground"), color(surface), TEXT]);
    }
    pairs.push(["primary button", color("primary-foreground"), color("primary"), TEXT]);
    pairs.push(["secondary button", color("secondary-foreground"), color("secondary"), TEXT]);
    pairs.push(["hovered item", color("accent-foreground"), color("accent"), TEXT]);
    check(pairs);
  });

  test(`${mode}: status colors can be read, plain and on their own tint`, () => {
    const color = palette(mode, "default");
    const background = color("background");
    const pairs: [string, Color, Color, number][] = [];
    for (const status of ["success", "warning", "danger", "info"]) {
      const tint = over(color(`${status}-solid`), background, 0.15);
      pairs.push([`${status} text`, color(status), background, TEXT]);
      pairs.push([`${status} text on its tint`, color(status), tint, TEXT]);
    }
    check(pairs);
  });

  for (const theme of THEMES) {
    test(`${mode}: SQL colors of the ${theme} editor theme can be read`, () => {
      const color = palette(mode, theme);
      check(
        ["keyword", "string", "number", "type", "comment"].map((part) => [
          `--sql-${part}`,
          color(`sql-${part}`),
          color("background"),
          // Comments are meant to step back; they are held to the lower bar.
          part === "comment" ? GRAPHIC : TEXT,
        ]),
      );
    });
  }

  test(`${mode}: the focus ring stands out`, () => {
    const color = palette(mode, "default");
    check(
      ["background", "sidebar", "popover"].map((surface) => [
        `ring on ${surface}`,
        color("ring"),
        color(surface),
        GRAPHIC,
      ]),
    );
  });
}
