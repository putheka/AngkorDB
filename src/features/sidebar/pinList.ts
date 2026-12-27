/** Tables pinned to the top of the sidebar (ANG-149). Pure; no alias imports (unit-tested in Node). */
import type { ObjectKind } from "../../bindings.ts";

export interface PinnedTable {
  schema: string;
  name: string;
  kind: ObjectKind;
}

export const sameTable = (
  a: Pick<PinnedTable, "schema" | "name">,
  b: Pick<PinnedTable, "schema" | "name">,
) => a.schema === b.schema && a.name === b.name;

export const isPinned = (
  pins: readonly PinnedTable[],
  table: Pick<PinnedTable, "schema" | "name">,
) => pins.some((p) => sameTable(p, table));

export function togglePin(pins: readonly PinnedTable[], table: PinnedTable): PinnedTable[] {
  return isPinned(pins, table) ? pins.filter((p) => !sameTable(p, table)) : [...pins, table];
}

/** The pin at `from` taken out and put back at `to`; out of range changes nothing. */
export function movePin(pins: readonly PinnedTable[], from: number, to: number): PinnedTable[] {
  const next = [...pins];
  if (from === to || to < 0 || to >= pins.length) return next;
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}

/** The last tables used that are not pinned already. */
export function recentNotPinned<T extends Pick<PinnedTable, "schema" | "name">>(
  recents: readonly T[],
  pins: readonly PinnedTable[],
  limit = 5,
): T[] {
  return recents.filter((r) => !isPinned(pins, r)).slice(0, limit);
}

/** The names that more than one of these tables has, so their schema has to be shown. */
export function clashingNames(
  tables: readonly Pick<PinnedTable, "schema" | "name">[],
): Set<string> {
  const schemas = new Map<string, Set<string>>();
  for (const { schema, name } of tables) {
    schemas.set(name, (schemas.get(name) ?? new Set()).add(schema));
  }
  return new Set([...schemas].filter(([, in_]) => in_.size > 1).map(([name]) => name));
}

/** Pins read back from storage: anything that isn't a table is dropped. */
export function sanitizePins(value: unknown): PinnedTable[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) =>
    typeof entry === "object" &&
    entry !== null &&
    "schema" in entry &&
    "name" in entry &&
    "kind" in entry &&
    typeof entry.schema === "string" &&
    typeof entry.name === "string" &&
    typeof entry.kind === "string"
      ? [{ schema: entry.schema, name: entry.name, kind: entry.kind as ObjectKind }]
      : [],
  );
}
