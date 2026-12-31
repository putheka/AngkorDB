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
 * Where a query lands that is dropped on the upper or lower half of another one, or on a folder.
 * `null` when it would stay where it is.
 */
export function dropPlace(
  groups: readonly { folder: string; items: readonly { id: number }[] }[],
  dragged: number,
  over: { kind: "query"; id: number; lower: boolean } | { kind: "folder"; folder: string },
): Drop | null {
  const home = groups.find((g) => g.items.some((q) => q.id === dragged));
  if (over.kind === "folder") {
    return home?.folder === over.folder ? null : { folder: over.folder, before: null };
  }
  const group = groups.find((g) => g.items.some((q) => q.id === over.id));
  if (!group || over.id === dragged) return null;
  const at = group.items.findIndex((q) => q.id === over.id);
  const before = over.lower ? (group.items[at + 1]?.id ?? null) : over.id;
  if (before === dragged) return null;
  if (group === home) {
    const own = group.items.findIndex((q) => q.id === dragged);
    if ((group.items[own + 1]?.id ?? null) === before) return null;
  }
  return { folder: group.folder, before };
}

/** One place up or down within its folder. `null` at the edge. */
export function nudge(
  groups: readonly { folder: string; items: readonly { id: number }[] }[],
  id: number,
  by: -1 | 1,
): Drop | null {
  const group = groups.find((g) => g.items.some((q) => q.id === id));
  const next = group?.items[group.items.findIndex((q) => q.id === id) + by];
  return next ? dropPlace(groups, id, { kind: "query", id: next.id, lower: by === 1 }) : null;
}
