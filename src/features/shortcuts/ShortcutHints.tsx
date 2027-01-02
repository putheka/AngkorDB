import { useEffect, useState } from "react";

import { COMMANDS, type CommandDef } from "@/features/shortcuts/commands";
import { HOLD_MS, nextHold, type Hold, type HoldEvent } from "@/features/shortcuts/hold";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { isAvailable, onCommandRun } from "@/features/shortcuts/registry";
import { MAIN_KEY, WINDOWS, withMainKey } from "@/lib/platform";
import { useGeneral } from "@/stores/general";

/** The list is a reminder, not the manual: that is the window with all shortcuts. */
const MOST_LISTED = 24;
/** Labels keep this far from the window's edge. */
const EDGE = 18;

interface Label {
  id: string;
  keys: string;
  x: number;
  y: number;
}
interface Hints {
  labels: Label[];
  rest: { id: string; title: string; keys: string }[];
  more: number;
}

/** On the screen, and not behind something or scrolled out of its list. */
function isInSight(element: Element, box: DOMRect): boolean {
  if (box.width === 0 || box.height === 0) return false;
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return top !== null && (element.contains(top) || top.contains(element));
}

/** What works right now: on the buttons that do it, and a list of the others. */
function look(): Hints | null {
  // Behind a dialog or a menu nothing of this can be used.
  if (document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")) return null;
  const labels: Label[] = [];
  for (const element of document.querySelectorAll("[data-shortcut]")) {
    const id = element.getAttribute("data-shortcut") ?? "";
    const keys = shortcutLabel(id);
    const box = element.getBoundingClientRect();
    const off = element instanceof HTMLButtonElement && element.disabled;
    if (!keys || off || !isAvailable(id) || !isInSight(element, box)) continue;
    const middle = box.left + box.width / 2;
    labels.push({
      id,
      keys,
      x: Math.min(Math.max(middle, EDGE), window.innerWidth - EDGE),
      y: box.bottom - 5,
    });
  }
  const shown = new Set(labels.map((l) => l.id));
  const others = COMMANDS.filter((c) => !c.hidden && !shown.has(c.id) && isAvailable(c.id))
    // What only this screen can do comes first.
    .sort((a, b) => Number(a.scope === "app") - Number(b.scope === "app"))
    .map((c: CommandDef) => ({ id: c.id, title: c.title, keys: shortcutLabel(c.id) }))
    .filter((c) => c.keys !== "");
  if (labels.length === 0 && others.length === 0) return null;
  return { labels, rest: others.slice(0, MOST_LISTED), more: others.length - MOST_LISTED };
}

/** Hold ⌘ on its own: the keys of what can be done here. They are gone with the next key. */
export function ShortcutHints() {
  const on = useGeneral((s) => s.shortcutHints);
  const [hints, setHints] = useState<Hints | null>(null);

  useEffect(() => {
    if (!on) return;
    let hold: Hold = "idle";
    let timer = 0;
    const tell = (event: HoldEvent) => {
      const before = hold;
      hold = nextHold(hold, event);
      const again = event.type === "down" && event.key === "Meta" && !event.repeat;
      if (hold === before && !again) return;
      clearTimeout(timer);
      if (hold === "waiting") timer = window.setTimeout(() => tell({ type: "waited" }), HOLD_MS);
      setHints(hold === "shown" ? look() : null);
    };
    // `nextHold` calls the main key Meta; on Windows that is Ctrl.
    const named = (e: KeyboardEvent) => (e.key === MAIN_KEY ? "Meta" : e.key);
    const onDown = (e: KeyboardEvent) =>
      tell({
        type: "down",
        key: named(e),
        repeat: e.repeat,
        withOthers: e.shiftKey || e.altKey || (WINDOWS ? e.metaKey : e.ctrlKey),
      });
    const onUp = (e: KeyboardEvent) => tell({ type: "up", key: named(e) });
    const onUse = () => tell({ type: "used" });
    const onLeave = () => tell({ type: "left" });
    // Released while another app had the keyboard: the mouse knows.
    const onMove = (e: PointerEvent) => {
      if (hold !== "idle" && !withMainKey(e)) onLeave();
    };
    const capture = { capture: true };
    const used = ["pointerdown", "wheel", "copy", "cut", "paste", "input"] as const;
    window.addEventListener("keydown", onDown, capture);
    window.addEventListener("keyup", onUp, capture);
    window.addEventListener("pointermove", onMove, capture);
    window.addEventListener("blur", onLeave);
    for (const name of used) window.addEventListener(name, onUse, { ...capture, passive: true });
    // The menu bar takes some keys before the page hears them.
    const stop = onCommandRun(onUse);
    return () => {
      clearTimeout(timer);
      stop();
      window.removeEventListener("keydown", onDown, capture);
      window.removeEventListener("keyup", onUp, capture);
      window.removeEventListener("pointermove", onMove, capture);
      window.removeEventListener("blur", onLeave);
      for (const name of used) window.removeEventListener(name, onUse, capture);
      setHints(null);
    };
  }, [on]);

  if (!hints) return null;
  return (
    // For the eyes: the window with all shortcuts says the same in words.
    <div aria-hidden data-shortcut-hints className="pointer-events-none fixed inset-0 z-[60]">
      {hints.labels.map(({ id, keys, x, y }) => (
        <span
          key={`${id}:${x}`}
          style={{ left: x, top: y }}
          className="absolute -translate-x-1/2 rounded border border-primary/60 bg-popover px-1 text-2xs leading-4 font-semibold whitespace-nowrap text-popover-foreground shadow-md"
        >
          {keys}
        </span>
      ))}
      {hints.rest.length > 0 && (
        <div className="absolute bottom-10 left-1/2 w-[min(46rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl bg-popover p-3 text-xs text-popover-foreground shadow-2xl ring-1 ring-foreground/15">
          <ul className="columns-2 gap-6 md:columns-3">
            {hints.rest.map(({ id, title, keys }) => (
              <li key={id} className="flex break-inside-avoid items-baseline gap-2 py-0.5">
                <span className="min-w-0 flex-1 truncate">{title}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{keys}</span>
              </li>
            ))}
          </ul>
          {hints.more > 0 && (
            <p className="mt-2 text-muted-foreground">
              {hints.more} more in all shortcuts ({shortcutLabel("app.shortcuts")})
            </p>
          )}
        </div>
      )}
    </div>
  );
}
