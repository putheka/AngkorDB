/**
 * What is chosen in the search, how often and how recently, so that it can go first (ANG-157).
 * Pure; no alias imports (unit-tested in Node).
 */

export interface Use {
  id: string;
  /** Times chosen, where each counts half after `HALF_LIFE`. As of `at`. */
  weight: number;
  at: number;
}

const HALF_LIFE = 14 * 24 * 60 * 60 * 1000;
/** Less than what starting with the typed letters is worth: that still wins. */
const MOST = 15;
const KEPT = 200;

const weightAt = ({ weight, at }: Use, now: number) =>
  weight * 0.5 ** (Math.max(0, now - at) / HALF_LIFE);

/** The list with `id` chosen once more, the last one first. */
export function noteUse(uses: readonly Use[], id: string, now: number): Use[] {
  const before = uses.find((u) => u.id === id);
  const weight = 1 + (before ? weightAt(before, now) : 0);
  return [{ id, weight, at: now }, ...uses.filter((u) => u.id !== id)].slice(0, KEPT);
}

/** What the use of each adds to the score of a match. */
export function boosts(uses: readonly Use[], now: number): ReadonlyMap<string, number> {
  return new Map(
    uses.map((use) => {
      const weight = weightAt(use, now);
      return [use.id, (MOST * weight) / (weight + 2)];
    }),
  );
}

/**
 * The commands to start with, before anything is typed: the ones used most, then what is likely
 * in the tab that is in front, then the rest as it was.
 */
export function startOrder<T extends { id: string }>(
  items: readonly T[],
  boost: ReadonlyMap<string, number>,
  likely: readonly string[],
): T[] {
  const place = ({ id }: T) => {
    const at = likely.indexOf(id);
    return at === -1 ? likely.length : at;
  };
  return [...items].sort(
    (a, b) => (boost.get(b.id) ?? 0) - (boost.get(a.id) ?? 0) || place(a) - place(b),
  );
}

/** Whatever is in storage, reduced to lists that can be used. */
export function readUses(value: unknown): Record<string, Use[]> {
  if (typeof value !== "object" || value === null || !("byConnection" in value)) return {};
  const saved = value.byConnection;
  if (typeof saved !== "object" || saved === null) return {};
  return Object.fromEntries(
    Object.entries(saved).map(([connection, list]) => [
      connection,
      (Array.isArray(list) ? list : []).flatMap((use: unknown) =>
        typeof use === "object" &&
        use !== null &&
        "id" in use &&
        "weight" in use &&
        "at" in use &&
        typeof use.id === "string" &&
        typeof use.weight === "number" &&
        Number.isFinite(use.weight) &&
        typeof use.at === "number"
          ? [{ id: use.id, weight: use.weight, at: use.at }]
          : [],
      ),
    ]),
  );
}
