import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { resolveDark } from "@/features/appearance/prefs";
import { displayOptions, startDisplayOptions, systemAccent } from "@/lib/displayOptions";
import { inNativeApp } from "@/lib/native";
import { WINDOWS } from "@/lib/platform";
import { useAppearance } from "@/stores/appearance";

/**
 * Keep <html> in step with the appearance settings (ANG-51): the `dark` class that the color
 * tokens switch on, the accent, the tint, the editor's syntax colors and the translucency. In "system" mode
 * the app follows macOS, live: no reload when the appearance changes. In the native app the
 * window's own theme follows too, so the title bar, menus and system dialogs match.
 */
export function startAppearance(): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");

  const apply = () => {
    const prefs = useAppearance.getState();
    const root = document.documentElement;
    const dark = resolveDark(prefs.mode, media.matches);
    root.classList.toggle("dark", dark);
    root.dataset["editorTheme"] = prefs.editorTheme;
    // Without the native window behind it there is nothing to see through to.
    root.classList.toggle(
      "translucent-sidebar",
      prefs.translucentSidebar && !WINDOWS && inNativeApp() && !displayOptions().reduceTransparency,
    );
    root.dataset["density"] = prefs.density;
    root.dataset["tint"] = prefs.tint;
    const tone = prefs.accent === "macos" ? systemAccent() : null;
    root.dataset["accent"] = tone ? `${tone.hue} ${tone.chroma}` : "app";
    if (tone) {
      root.style.setProperty("--accent-hue", String(tone.hue));
      root.style.setProperty("--accent-chroma", String(tone.chroma));
      // Behind the row that is picked in the explorer.
      root.style.setProperty("--accent-chroma-soft", (tone.chroma / 4).toFixed(3));
    }
    if (inNativeApp()) {
      // `null` hands the window back to macOS.
      try {
        void getCurrentWindow()
          .setTheme(prefs.mode === "system" ? null : prefs.mode)
          .catch(() => undefined);
      } catch {
        // No window to tell: the page still follows the setting.
      }
    }
  };

  let zoomed = 1;
  const applyZoom = () => {
    const { zoom } = useAppearance.getState();
    if (zoom === zoomed || !inNativeApp()) return;
    zoomed = zoom;
    try {
      void getCurrentWebview()
        .setZoom(zoom)
        .catch(() => undefined);
    } catch {
      // No webview to zoom (the browser): the setting is kept for the app.
    }
  };

  startDisplayOptions(apply);
  applyZoom();
  media.addEventListener("change", apply);
  const stop = useAppearance.subscribe(() => {
    apply();
    applyZoom();
  });
  return () => {
    media.removeEventListener("change", apply);
    stop();
  };
}
