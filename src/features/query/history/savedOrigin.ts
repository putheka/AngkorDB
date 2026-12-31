/** Saved queries: where the text of a tab came from, and where one is dropped. Pure (tested in Node). */

/** The saved query a tab was opened from, or saved to. */
export interface SavedOrigin {
  id: number;
  name: string;
  /** `versionOf` its text when this tab last read or wrote it. */
  version: string;
}

/** Tells two texts apart without keeping either (cyrb53). The space around them doesn't count. */
export function versionOf(sql: string): string {
  const text = sql.trim();
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/**
 * What ⌘S does: ask for a name, write it back, or ask first because the saved query was changed
 * somewhere else since. `gone`: it was deleted, so it needs a name again.
 */
export function saveStep(
  origin: SavedOrigin | undefined,
  stored: readonly { id: number; sql: string }[],
  text: string,
): "name" | "gone" | "write" | "ask" {
  if (!origin) return "name";
  const now = stored.find((q) => q.id === origin.id);
  if (!now) return "gone";
  const version = versionOf(now.sql);
  return version === origin.version || version === versionOf(text) ? "write" : "ask";
}

export interface Drop {
  folder: string;
  /** The query it goes in front of; `null`: at the end. */
  before: number | null;
}

/**
 * Where a query lands that goes to place `to` in the list as it is on the screen: folders with
 * their queries below them, those of a closed folder left out. What is above it says which folder
 * that is. `null` when it would stay where it is.
 */
export function dropAt(
  groups: readonly { folder: string; items: readonly { id: number }[] }[],
  isOpen: (folder: string) => boolean,
  dragged: number,
  to: number,
): Drop | null {
  const rows = groups.flatMap(({ folder, items }) => [
    ...(folder === "" ? [] : [{ folder, id: null }]),
    ...(isOpen(folder) ? items.map(({ id }) => ({ folder, id })) : []),
  ]);
  const above = rows.filter((row) => row.id !== dragged)[to - 1];
  const folder = above?.folder ?? "";
  const items = groups.find((g) => g.folder === folder)?.items ?? [];
  const others = items.filter((q) => q.id !== dragged);
  // Below the name of a closed folder: into it, at the end.
  const next =
    above && above.id !== null
      ? others[others.findIndex((q) => q.id === above.id) + 1]
      : isOpen(folder)
        ? others[0]
        : undefined;
  const before = next?.id ?? null;
  const own = items.findIndex((q) => q.id === dragged);
  if (own !== -1 && (items[own + 1]?.id ?? null) === before) return null;
  return { folder, before };
}

/** The queries after a drop, before the app's own list says the same. */
export function dropped<T extends { id: number; folder: string }>(
  queries: readonly T[],
  dragged: number,
  { folder, before }: Drop,
): T[] {
  const query = queries.find((q) => q.id === dragged);
  if (!query) return [...queries];
  const others = queries.filter((q) => q.id !== dragged);
  const at = others.findIndex((q) => q.id === before);
  others.splice(at === -1 ? others.length : at, 0, { ...query, folder });
  return others;
}

/** One place up or down within its folder. `null` at the edge. */
export function nudge(
  groups: readonly { folder: string; items: readonly { id: number }[] }[],
  id: number,
  by: -1 | 1,
): Drop | null {
  const group = groups.find((g) => g.items.some((q) => q.id === id));
  if (!group) return null;
  const at = group.items.findIndex((q) => q.id === id);
  if (!group.items[at + by]) return null;
  return { folder: group.folder, before: group.items[by === 1 ? at + 2 : at - 1]?.id ?? null };
}
