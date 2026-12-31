/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { STRONGEST } from "../features/appearance/accent.ts";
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
    for (const surface of ["background", "card", "popover", "sidebar", "canvas"]) {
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

  test(`${mode}: every accent of macOS can be read, as text and under text`, () => {
    const color = palette(mode, "default");
    const root = mode === "dark" ? ".dark" : ":root";
    const rule = tokensOf(css, `${root}:where([data-accent]:not([data-accent="app"]))`);
    const pairs: [string, Color, Color, number][] = [];
    for (let hue = 0; hue < 360; hue += 5) {
      for (const chroma of [0, 0.05, 0.1, STRONGEST]) {
        const accent = (name: string) =>
          parseColor(
            (rule.get(`--${name}`) ?? "")
              .replace("var(--accent-chroma-soft)", String(chroma / 4))
              .replace("var(--accent-chroma)", String(chroma))
              .replace("var(--accent-hue)", String(hue)),
          );
        const tone = `hue ${hue}, chroma ${chroma}`;
        const [primary, picked] = [accent("primary"), accent("sidebar-accent")];
        pairs.push(
          [`button, ${tone}`, color("primary-foreground"), primary, TEXT],
          [`link, ${tone}`, primary, color("background"), TEXT],
          [`picked row, ${tone}`, color("sidebar-accent-foreground"), picked, TEXT],
          [`ring, ${tone}`, accent("ring"), color("background"), GRAPHIC],
        );
      }
    }
    check(pairs);
  });

  test(`${mode}: what is written between the panels can be read on every tint`, () => {
    const color = palette(mode, "default");
    const root = mode === "dark" ? ":root.dark" : ":root";
    const pairs: [string, Color, Color, number][] = [];
    for (const tint of ["soft", "full"]) {
      const rule = tokensOf(css, `${root}[data-tint="${tint}"][data-environment]`);
      for (const environment of ["green", "yellow", "red"]) {
        const hue = tokensOf(css, `:root[data-environment="${environment}"]`);
        const canvas = parseColor(
          (rule.get("--canvas") ?? "").replace(
            "var(--environment-hue)",
            hue.get("--environment-hue") ?? "",
          ),
        );
        for (const text of ["foreground", "muted-foreground"]) {
          pairs.push([`${text} on ${tint} ${environment}`, color(text), canvas, TEXT]);
        }
      }
    }
    // The tag of a connection has a ground of its own (EnvTag.tsx).
    for (const [status, share] of [
      ["success", 0.15],
      ["warning", 0.2],
      ["danger", 0.15],
    ] as const) {
      const ground = over(color(`${status}-solid`), color("background"), share);
      pairs.push([`${status} tag`, color(status), ground, TEXT]);
    }
    check(pairs);
  });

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
