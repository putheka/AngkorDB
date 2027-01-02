import type { Theme } from "@glideapps/glide-data-grid";
import { useMemo, useSyncExternalStore } from "react";

import { gridMetrics, type AppearancePrefs } from "@/features/appearance/prefs";
import type { ChipTone } from "@/features/grid/chips";
import { useAppearance } from "@/stores/appearance";

let probe: CanvasRenderingContext2D | null = null;

/**
 * Any CSS color (our tokens are `oklch(...)`) as an `rgba(...)` string. The grid's canvas code
 * does its own color math and only understands plain colors, so paint one pixel and read it back.
 */
function toRgba(color: string): string {
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!probe) return color;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000"; // a color the browser can't parse would keep the previous one
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = probe.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${a / 255})`;
}

/** The current value of a CSS variable, as a plain color. */
function token(name: string): string {
  const probeEl = document.createElement("span");
  probeEl.style.color = `var(${name})`;
  document.body.appendChild(probeEl);
  const resolved = getComputedStyle(probeEl).color;
  probeEl.remove();
  return toRgba(resolved);
}

const FONTS = {
  system:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "Helvetica Neue", sans-serif',
  mono: '"SF Mono", ui-monospace, Menlo, "Cascadia Mono", Consolas, monospace',
} as const;

/** The font of the columns that are monospace when fonts go by the value. */
export const MONO_FONT = FONTS.mono;

/** `rgba(r, g, b, a)` with another alpha. */
function withAlpha(rgba: string, alpha: number): string {
  const [r = "0", g = "0", b = "0"] = rgba.match(/[\d.]+/g) ?? [];
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** The grid's colors and fonts from our theme tokens, so it matches the rest of the window. */
export function buildGridTheme(
  prefs: Pick<AppearancePrefs, "density" | "gridFont" | "gridFontSize">,
): Partial<Theme> {
  const background = token("--background");
  const foreground = token("--foreground");
  const muted = token("--muted-foreground");
  const mutedBackground = token("--muted");
  const border = token("--border");
  const accent = token("--app-accent");
  const size = prefs.gridFontSize;

  return {
    accentColor: accent,
    accentFg: token("--primary-foreground"),
    accentLight: withAlpha(accent, 0.16),
    textDark: foreground,
    textMedium: muted,
    textLight: muted,
    textHeader: muted,
    textHeaderSelected: token("--primary-foreground"),
    bgCell: background,
    bgCellMedium: mutedBackground,
    bgHeader: background,
    bgHeaderHasFocus: mutedBackground,
    bgHeaderHovered: mutedBackground,
    bgIconHeader: background,
    fgIconHeader: accent,
    // Lines between rows only: they lead the eye along a row, and columns line up on their own.
    borderColor: border,
    horizontalBorderColor: border,
    headerBottomBorderColor: border,
    headerFontStyle: `600 ${size - 1}px`,
    baseFontStyle: `${size}px`,
    markerFontStyle: `${size - 2}px`,
    // By value: text is the base, and monospace columns ask for theirs.
    fontFamily: prefs.gridFont === "mono" ? FONTS.mono : FONTS.system,
    editorFontSize: `${size}px`,
    cellHorizontalPadding: gridMetrics(prefs).cellPadding,
  };
}

export type ChipColors = Record<ChipTone, { text: string; fill: string; line: string }>;

/** The colors of the status chips, ready for the canvas. */
function buildChipColors(): ChipColors {
  const chip = (text: string, solid: string) => {
    const base = token(solid);
    return { text: token(text), fill: withAlpha(base, 0.13), line: withAlpha(base, 0.38) };
  };
  return {
    success: chip("--success", "--success-solid"),
    warning: chip("--warning", "--warning-solid"),
    danger: chip("--danger", "--danger-solid"),
    info: chip("--info", "--info-solid"),
    neutral: chip("--foreground", "--muted-foreground"),
  };
}

function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-contrast", "data-accent"],
  });
  return () => observer.disconnect();
}

/** Which set of colors is on: light or dark, how much contrast, which accent. */
const colorSet = () => {
  const { classList, dataset } = document.documentElement;
  return `${classList.contains("dark") ? "dark" : "light"} ${dataset["contrast"] ?? "normal"} ${dataset["accent"] ?? "app"}`;
};

/** Grid theme that follows light/dark mode, the font and the density. */
export function useGridTheme(): Partial<Theme> {
  const colors = useSyncExternalStore(subscribeToTheme, colorSet);
  const density = useAppearance((s) => s.density);
  const gridFont = useAppearance((s) => s.gridFont);
  const gridFontSize = useAppearance((s) => s.gridFontSize);
  return useMemo(() => {
    // Not read, but the tokens `buildGridTheme` resolves change with them.
    void colors;
    return buildGridTheme({ density, gridFont, gridFontSize });
  }, [colors, density, gridFont, gridFontSize]);
}

/** The colors of the status chips; they follow light/dark mode and contrast. */
export function useChipColors(): ChipColors {
  const colors = useSyncExternalStore(subscribeToTheme, colorSet);
  return useMemo(() => {
    // Not read, but the tokens `buildChipColors` resolves change with it.
    void colors;
    return buildChipColors();
  }, [colors]);
}
