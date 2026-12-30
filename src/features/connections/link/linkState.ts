/**
 * Is the front connection there, and when to look again (ANG-168). Pure; no alias imports
 * (unit-tested in Node).
 */

export interface Link {
  /** `lost`: the server doesn't answer, and what is on screen is what was loaded before. */
  state: "ok" | "lost";
  /** How many times in a row it was looked for and not found. */
  tries: number;
  /** Why, in the words of the last try. */
  reason: string | null;
}

export const LINK_OK: Link = { state: "ok", tries: 0, reason: null };

/** While all is well. */
export const WATCH_MS = 5000;
/** After each try that failed; after the last one it is the person's turn. */
export const PAUSES_MS = [1000, 2000, 4000, 8000, 15_000, 30_000] as const;

/** The link after a look: `reason` is why there was no answer, `null` when there was one. */
export function afterLook(link: Link, reason: string | null): Link {
  return reason === null ? LINK_OK : { state: "lost", tries: link.tries + 1, reason };
}

/** How long to wait before looking again; `null`: not by itself any more. */
export function pauseBeforeNext(link: Link): number | null {
  if (link.state === "ok") return WATCH_MS;
  return PAUSES_MS[link.tries - 1] ?? null;
}

/** A timer this late means the computer slept: whatever was open may be gone. */
export const sleptThrough = (expectedAt: number, now: number): boolean => now - expectedAt > 10_000;

/** What the bar says after "Connection lost". */
export function describeLink(link: Link, looking: boolean, secondsLeft: number): string {
  if (looking) return "Trying to reconnect…";
  if (pauseBeforeNext(link) === null) return `Stopped after ${link.tries} tries.`;
  return `Trying again in ${Math.max(1, secondsLeft)} s.`;
}
