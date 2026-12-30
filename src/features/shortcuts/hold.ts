/**
 * Is ⌘ held down on its own, long enough to be a question? Pure (unit-tested in Node); the
 * window's events and the clock are `ShortcutHints`'s.
 */

/** Longer than any ⌘C or ⌘Tab takes. */
export const HOLD_MS = 800;

/** `spent`: ⌘ is down, but was used for something. It asks again only when pressed anew. */
export type Hold = "idle" | "waiting" | "shown" | "spent";

export type HoldEvent =
  | { type: "down"; key: string; repeat: boolean; withOthers: boolean }
  | { type: "up"; key: string }
  /** `HOLD_MS` have gone by. */
  | { type: "waited" }
  /** ⌘ did something: a click, a copy, a command from the menu bar. */
  | { type: "used" }
  /** The window lost the keyboard, or ⌘ turned out to be up. */
  | { type: "left" };

export function nextHold(hold: Hold, event: HoldEvent): Hold {
  switch (event.type) {
    case "down":
      if (event.key !== "Meta") return hold === "idle" ? "idle" : "spent";
      if (event.withOthers) return "spent";
      return event.repeat ? hold : "waiting";
    case "up":
      return event.key === "Meta" ? "idle" : hold;
    case "waited":
      return hold === "waiting" ? "shown" : hold;
    case "used":
      return hold === "idle" ? "idle" : "spent";
    case "left":
      return "idle";
  }
}
