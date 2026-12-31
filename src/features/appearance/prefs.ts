/**
 * What the person can set about how the app looks (ANG-51). Checked on the way in, so anything
 * odd in storage falls back to the defaults. No alias imports (unit-tested in Node).
 */

/** `system` follows macOS and changes with it, live. */
export type AppearanceMode = "system" | "light" | "dark";
export const APPEARANCE_MODES: readonly AppearanceMode[] = ["system", "light", "dark"];

export type Density = "compact" | "normal" | "comfortable";
export const DENSITIES: readonly Density[] = ["compact", "normal", "comfortable"];

/** `auto`: text in the system font; numbers, dates, ids, JSON and the like in monospace. */
export type GridFont = "auto" | "system" | "mono";
export const GRID_FONTS: readonly GridFont[] = ["auto", "system", "mono"];
export const GRID_FONT_SIZES = [11, 12, 13, 14, 15, 16] as const;

/** Colors of SQL syntax, in the editor and wherever SQL is shown. `default` is the app's own. */
export type EditorTheme = "default" | "ocean" | "warm" | "mono";
export const EDITOR_THEMES: Record<EditorTheme, string> = {
  default: "Default",
  ocean: "Ocean",
  warm: "Warm",
  mono: "Monochrome",
};

/** `app`: AngkorDB's own blue. `macos`: the color picked in System Settings ▸ Appearance. */
export type Accent = "app" | "macos";
export const ACCENTS: readonly Accent[] = ["app", "macos"];

/** How strongly the space between the panels shows the environment of the connection in front. */
export type Tint = "off" | "soft" | "full";
export const TINTS: readonly Tint[] = ["off", "soft", "full"];

/** The sizes of View ▸ Zoom In and Zoom Out; 1 is actual size. */
export const ZOOM_STEPS = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75] as const;

/** The next size up (`1`) or down (`-1`), staying at the end of the list. */
export function stepZoom(current: number, direction: 1 | -1): number {
  let at = 0;
  ZOOM_STEPS.forEach((step, i) => {
    if (Math.abs(step - current) < Math.abs((ZOOM_STEPS[at] ?? 1) - current)) at = i;
  });
  return ZOOM_STEPS[Math.min(Math.max(at + direction, 0), ZOOM_STEPS.length - 1)] ?? 1;
}

export interface AppearancePrefs {
  mode: AppearanceMode;
  accent: Accent;
  tint: Tint;
  density: Density;
  gridFont: GridFont;
  gridFontSize: number;
  editorTheme: EditorTheme;
  /** The sidebar shows the desktop through it (macOS vibrancy). */
  translucentSidebar: boolean;
  /** How large everything is drawn: 1 is actual size. */
  zoom: number;
}

export const DEFAULT_APPEARANCE: AppearancePrefs = {
  mode: "system",
  accent: "app",
  tint: "off",
  density: "normal",
  gridFont: "auto",
  gridFontSize: 12,
  editorTheme: "default",
  translucentSidebar: true,
  zoom: 1,
};

export interface GridMetrics {
  rowHeight: number;
  headerHeight: number;
  cellPadding: number;
}

/** Row and header heights of a table; explorer and controls have theirs (ANG-224). */
export const DENSITY_METRICS: Record<Density, GridMetrics> = {
  compact: { rowHeight: 24, headerHeight: 28, cellPadding: 8 },
  normal: { rowHeight: 30, headerHeight: 36, cellPadding: 12 },
  comfortable: { rowHeight: 38, headerHeight: 42, cellPadding: 14 },
};

/** Whether the app is dark: the person's choice, or macOS's when they chose to follow it. */
export function resolveDark(mode: AppearanceMode, systemDark: boolean): boolean {
  return mode === "system" ? systemDark : mode === "dark";
}

/**
 * Row height that fits the font, whatever the density and the font size are. Thai stacks two marks
 * above a letter and Khmer puts consonants below: with less than this they are cut off.
 */
export function gridMetrics(prefs: Pick<AppearancePrefs, "density" | "gridFontSize">): GridMetrics {
  const base = DENSITY_METRICS[prefs.density];
  const least = Math.ceil(prefs.gridFontSize * 1.65);
  return { ...base, rowHeight: Math.max(base.rowHeight, least) };
}

const isOneOf = <T extends number | string>(list: readonly T[], value: unknown): value is T =>
  list.includes(value as T);

/** Take what is stored (or anything else) and give back valid preferences. */
export function sanitizeAppearance(value: unknown): AppearancePrefs {
  const saved: Record<string, unknown> =
    typeof value === "object" && value !== null ? { ...value } : {};
  const prefs = { ...DEFAULT_APPEARANCE };
  if (isOneOf(APPEARANCE_MODES, saved["mode"])) prefs.mode = saved["mode"];
  if (isOneOf(ACCENTS, saved["accent"])) prefs.accent = saved["accent"];
  if (isOneOf(TINTS, saved["tint"])) prefs.tint = saved["tint"];
  if (isOneOf(DENSITIES, saved["density"])) prefs.density = saved["density"];
  if (isOneOf(GRID_FONTS, saved["gridFont"])) prefs.gridFont = saved["gridFont"];
  if (isOneOf(GRID_FONT_SIZES, saved["gridFontSize"])) prefs.gridFontSize = saved["gridFontSize"];
  if (
    typeof saved["editorTheme"] === "string" &&
    Object.hasOwn(EDITOR_THEMES, saved["editorTheme"])
  ) {
    prefs.editorTheme = saved["editorTheme"] as EditorTheme;
  }
  if (isOneOf(ZOOM_STEPS, saved["zoom"])) prefs.zoom = saved["zoom"];
  if (typeof saved["translucentSidebar"] === "boolean") {
    prefs.translucentSidebar = saved["translucentSidebar"];
  }
  return prefs;
}
