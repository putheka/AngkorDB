import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  DEFAULT_APPEARANCE,
  sanitizeAppearance,
  type AppearancePrefs,
} from "@/features/appearance/prefs";

interface AppearanceState extends AppearancePrefs {
  set: (patch: Partial<AppearancePrefs>) => void;
}

/** Light or dark, grid density and fonts, editor colors: one setting for the app, kept across restarts. */
export const useAppearance = create<AppearanceState>()(
  persist(
    (set) => ({
      ...DEFAULT_APPEARANCE,
      set: (patch) => set(patch),
    }),
    {
      name: "angkordb.appearance",
      version: 3,
      // What used to be the default, almost nobody chose. Compact became Normal (2), and
      // monospace everywhere became fonts that fit the value (3).
      migrate: (saved, version) => {
        const prefs = sanitizeAppearance(saved);
        if (version < 2 && prefs.density === "compact") prefs.density = "normal";
        if (version < 3 && prefs.gridFont === "mono") prefs.gridFont = "auto";
        return prefs;
      },
      storage: createJSONStorage(() => localStorage),
      partialize: (s): AppearancePrefs => ({
        mode: s.mode,
        accent: s.accent,
        tint: s.tint,
        density: s.density,
        gridFont: s.gridFont,
        gridFontSize: s.gridFontSize,
        editorTheme: s.editorTheme,
        translucentSidebar: s.translucentSidebar,
        zoom: s.zoom,
      }),
      merge: (saved, current) => ({ ...current, ...sanitizeAppearance(saved) }),
    },
  ),
);
