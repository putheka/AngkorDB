import type { DisplayOptions } from "@/bindings";
import { toneOf } from "@/features/appearance/accent";
import { commands } from "@/lib/ipc";
import { listenInWindow } from "@/lib/windowEvents";

const MEDIA = {
  reduceMotion: "(prefers-reduced-motion: reduce)",
  reduceTransparency: "(prefers-reduced-transparency: reduce)",
  increaseContrast: "(prefers-contrast: more)",
} as const satisfies Record<Exclude<keyof DisplayOptions, "accentColor">, string>;
const KEYS = ["reduceMotion", "reduceTransparency", "increaseContrast"] as const;

let current: DisplayOptions = {
  reduceMotion: false,
  reduceTransparency: false,
  increaseContrast: false,
  accentColor: null,
};

/** What the person asked of every app in System Settings ▸ Accessibility ▸ Display. */
export const displayOptions = (): DisplayOptions => current;

/** The accent color of macOS as hue and strength; `null` where there is none (a browser). */
export const systemAccent = () => toneOf(current.accentColor ?? "");

/** How long something that moves may take: no time at all with less motion. */
export const motionMs = (ms: number): number => (current.reduceMotion ? 0 : ms);

/**
 * Keep <html> in step with these settings (ANG-237): the styles follow `data-motion`,
 * `data-transparency` and `data-contrast`. macOS is asked, as its web view doesn't report every
 * one; what the page itself hears counts too (and is all there is in a browser).
 */
export function startDisplayOptions(onChange: () => void): void {
  let system: DisplayOptions = current;
  const lists = KEYS.map((key) => [key, window.matchMedia(MEDIA[key])] as const);

  const apply = () => {
    const next = { ...system };
    for (const [key, list] of lists) next[key] ||= list.matches;
    current = next;
    const { dataset } = document.documentElement;
    dataset["motion"] = next.reduceMotion ? "less" : "full";
    dataset["transparency"] = next.reduceTransparency ? "less" : "full";
    dataset["contrast"] = next.increaseContrast ? "more" : "normal";
    onChange();
  };
  const tell = (options: DisplayOptions) => {
    system = options;
    apply();
  };
  const ask = () =>
    void commands
      .displayOptions()
      .then(tell)
      .catch(() => undefined);

  apply();
  ask();
  for (const [, list] of lists) list.addEventListener("change", apply);
  // macOS says so at once. Coming back to the app asks again, in case that was missed.
  void listenInWindow<DisplayOptions>("display-options", tell).catch(() => undefined);
  window.addEventListener("focus", ask);
}
