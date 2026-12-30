/**
 * The areas F6 goes through (ANG-238), in the order they are on the screen. Pure; no alias
 * imports (unit-tested in Node).
 */
export const AREAS = ["sidebar", "content", "bar", "details"] as const;
export type Area = (typeof AREAS)[number];

/** The next (or previous) area among those there now, around the ends. */
export function nextArea(present: readonly Area[], from: Area | null, back: boolean): Area | null {
  const order = AREAS.filter((a) => present.includes(a));
  if (order.length === 0) return null;
  const at = from === null ? -1 : order.indexOf(from);
  // Coming from nowhere, or from an area that is gone: the content is what people want.
  if (at === -1) return order.includes("content") ? "content" : (order[0] ?? null);
  return order[(at + (back ? -1 : 1) + order.length) % order.length] ?? null;
}

/**
 * Letters typed in a list jump to the line that starts with them: the next one after `from`, or
 * `from` itself while the word grows. One letter again and again goes through its lines.
 */
export function lineStartingWith(
  labels: readonly (string | null)[],
  from: number,
  typed: string,
): number {
  const text = typed.toLowerCase();
  if (!text || labels.length === 0) return -1;
  const same = [...text].every((c) => c === text[0]);
  const wanted = same ? (text[0] ?? "") : text;
  const start = same ? from + 1 : Math.max(from, 0);
  for (let i = 0; i < labels.length; i++) {
    const at = (start + i) % labels.length;
    if (labels[at]?.toLowerCase().startsWith(wanted)) return at;
  }
  return -1;
}
