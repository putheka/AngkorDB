/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_APPEARANCE,
  DENSITIES,
  DENSITY_METRICS,
  gridMetrics,
  resolveDark,
  sanitizeAppearance,
  stepZoom,
  ZOOM_STEPS,
} from "./prefs.ts";

test("system follows macOS, and the other two ignore it", () => {
  assert.equal(resolveDark("system", true), true);
  assert.equal(resolveDark("system", false), false);
  assert.equal(resolveDark("dark", false), true);
  assert.equal(resolveDark("light", true), false);
});

test("a row is always tall enough for its text, and denser means shorter", () => {
  const heights = DENSITIES.map((density) => gridMetrics({ density, gridFontSize: 13 }).rowHeight);
  assert.deepEqual(heights, [24, 30, 38]);
  // A big font pushes a compact row up so text isn't cut off.
  assert.equal(gridMetrics({ density: "compact", gridFontSize: 13 }).rowHeight, 24);
  assert.equal(gridMetrics({ density: "compact", gridFontSize: 16 }).rowHeight, 27);
  assert.equal(gridMetrics({ density: "comfortable", gridFontSize: 16 }).rowHeight, 38);
  for (const density of DENSITIES) {
    const m = DENSITY_METRICS[density];
    assert.ok(m.headerHeight > m.rowHeight, density);
  }
});

test("what is stored is checked, and anything odd falls back to the default", () => {
  assert.deepEqual(sanitizeAppearance(undefined), DEFAULT_APPEARANCE);
  assert.deepEqual(sanitizeAppearance("dark"), DEFAULT_APPEARANCE);
  assert.deepEqual(sanitizeAppearance(null), DEFAULT_APPEARANCE);
  assert.deepEqual(
    sanitizeAppearance({
      mode: "dark",
      accent: "macos",
      tint: "soft",
      density: "compact",
      gridFont: "mono",
      gridFontSize: 15,
      editorTheme: "ocean",
      translucentSidebar: false,
      zoom: 1.25,
    }),
    {
      mode: "dark",
      accent: "macos",
      tint: "soft",
      density: "compact",
      gridFont: "mono",
      gridFontSize: 15,
      editorTheme: "ocean",
      translucentSidebar: false,
      zoom: 1.25,
    },
  );
  assert.deepEqual(
    sanitizeAppearance({
      mode: "auto",
      density: "huge",
      gridFont: "comic",
      gridFontSize: 99,
      editorTheme: "toString",
      translucentSidebar: "yes",
      zoom: 3,
    }),
    DEFAULT_APPEARANCE,
  );
  // One bad value does not spoil the others.
  assert.equal(sanitizeAppearance({ mode: "light", density: 3 }).mode, "light");
  assert.equal(
    sanitizeAppearance({ mode: "light", density: 3 }).density,
    DEFAULT_APPEARANCE.density,
  );
});

test("zoom goes up and down the list of sizes and stops at its ends", () => {
  assert.equal(stepZoom(1, 1), 1.1);
  assert.equal(stepZoom(1, -1), 0.9);
  assert.equal(stepZoom(1.1, 1), 1.25);
  assert.equal(stepZoom(1.75, 1), 1.75);
  assert.equal(stepZoom(0.7, -1), 0.7);
  // Something between sizes goes to the nearest first.
  assert.equal(stepZoom(1.04, 1), 1.1);
  assert.equal(stepZoom(1.2, -1), 1.1);
  for (const step of ZOOM_STEPS) assert.equal(sanitizeAppearance({ zoom: step }).zoom, step);
  assert.equal(sanitizeAppearance({ zoom: 1.3 }).zoom, 1);
});
