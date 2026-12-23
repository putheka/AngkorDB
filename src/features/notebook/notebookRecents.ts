/** The notebooks opened or saved last (ANG-117). Pure (unit-tested in Node). */

export interface RecentNotebook {
  path: string;
  title: string;
  /** ISO 8601: when it was opened or saved. */
  at: string;
}

export const MAX_RECENT = 10;

/** `entry` first, any earlier entry for the same file gone, at most `MAX_RECENT` kept. */
export function pushRecent(
  list: readonly RecentNotebook[],
  entry: RecentNotebook,
): RecentNotebook[] {
  return [entry, ...list.filter((r) => r.path !== entry.path)].slice(0, MAX_RECENT);
}

/** The list without a file that turned out not to be there. */
export function dropRecent(list: readonly RecentNotebook[], path: string): RecentNotebook[] {
  return list.filter((r) => r.path !== path);
}

/** Whatever is in storage, reduced to valid entries. */
export function readRecents(value: unknown): RecentNotebook[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: RecentNotebook[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { path, title, at } = item as Record<string, unknown>;
    if (typeof path !== "string" || path === "" || seen.has(path)) continue;
    seen.add(path);
    result.push({
      path,
      title: typeof title === "string" && title !== "" ? title : path,
      at: typeof at === "string" ? at : "",
    });
    if (result.length >= MAX_RECENT) break;
  }
  return result;
}
