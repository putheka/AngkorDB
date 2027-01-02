import { useEffect, useRef, useState } from "react";

import { Providers } from "@/app/Providers";
import type { ColorTag } from "@/bindings";
import { Segmented } from "@/components/Segmented";
import { Toasts } from "@/components/Toasts";
import { Buttons, Choices, Fields } from "@/dev/gallery/Controls";
import { Dialogs, Menus } from "@/dev/gallery/Layers";
import { Chips, Colors, Empty, Icons, Type } from "@/dev/gallery/Looks";
import { GalleryContext } from "@/dev/gallery/options";
import { useShownStates } from "@/dev/gallery/shown";
import { ENVIRONMENTS } from "@/features/connections/environment";
import { useAppearance } from "@/stores/appearance";

const MODES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;
const ACCENT = [
  { value: "app", label: "Blue" },
  { value: "macos", label: "macOS" },
] as const;
const TINT = [
  { value: "off", label: "No tint" },
  { value: "soft", label: "Soft" },
  { value: "full", label: "Full" },
] as const;
const DENSITY = [
  { value: "compact", label: "Compact" },
  { value: "normal", label: "Normal" },
  { value: "comfortable", label: "Comfortable" },
] as const;

/**
 * Every control in every state, to check by eye (ANG-143): `/gallery` in `npm run dev`. Never in
 * the app itself: `main.tsx` only loads it in dev mode, and the build fails if it is in there.
 */
export function Gallery() {
  const mode = useAppearance((s) => s.mode);
  const accent = useAppearance((s) => s.accent);
  const tint = useAppearance((s) => s.tint);
  const density = useAppearance((s) => s.density);
  const set = useAppearance((s) => s.set);
  const [environment, setEnvironment] = useState<ColorTag>("green");
  const [long, setLong] = useState(false);
  const [still, setStill] = useState(false);
  useShownStates();

  useEffect(() => {
    if (environment === "none") delete document.documentElement.dataset["environment"];
    else document.documentElement.dataset["environment"] = environment;
  }, [environment]);
  useEffect(() => {
    // Not on <html>: what macOS says is kept there. Menus and dialogs are in <body> too.
    if (still) document.body.dataset["motion"] = "less";
    else delete document.body.dataset["motion"];
  }, [still]);

  const page = useRef<HTMLElement>(null);
  /** Where the page was before its samples were made anew. */
  const top = useRef(0);
  useEffect(() => {
    // The command list scrolls to its first item when it comes: back after that.
    const timer = window.setTimeout(() => page.current?.scrollTo(0, top.current));
    return () => window.clearTimeout(timer);
  }, [long]);

  return (
    <Providers>
      <GalleryContext value={{ environment, long }}>
        <div className="flex h-dvh flex-col bg-background text-foreground">
          <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-canvas px-6 py-3">
            <h1 className="mr-auto text-sm font-semibold">Gallery</h1>
            <Segmented
              label="Mode"
              role="choice"
              options={MODES}
              value={mode}
              onChange={(value) => set({ mode: value })}
            />
            <Segmented
              label="Environment"
              role="choice"
              options={ENVIRONMENTS}
              value={environment}
              onChange={setEnvironment}
            />
            <Segmented
              label="Tint"
              role="choice"
              options={TINT}
              value={tint}
              onChange={(value) => set({ tint: value })}
            />
            <Segmented
              label="Accent"
              role="choice"
              options={ACCENT}
              value={accent}
              onChange={(value) => set({ accent: value })}
            />
            <Segmented
              label="Density"
              role="choice"
              options={DENSITY}
              value={density}
              onChange={(value) => set({ density: value })}
            />
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={still} onChange={(e) => setStill(e.target.checked)} />
              Less motion
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={long}
                onChange={(e) => {
                  top.current = page.current?.scrollTop ?? 0;
                  setLong(e.target.checked);
                }}
              />
              Long text
            </label>
          </header>
          <main ref={page} className="relative min-h-0 flex-1 overflow-y-auto">
            {/* Fields keep what they started with, so another text needs new ones. */}
            <div key={String(long)} className="mx-auto max-w-5xl px-6 pb-16 *:first:border-t-0">
              <Colors />
              <Type />
              <Icons />
              <Chips />
              <Buttons />
              <Fields />
              <Choices />
              <Menus />
              <Dialogs />
              <Empty />
            </div>
          </main>
        </div>
        <Toasts />
      </GalleryContext>
    </Providers>
  );
}
