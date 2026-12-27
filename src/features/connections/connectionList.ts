/**
 * The order of the welcome screen: groups by name, and in each the connection used last on top.
 * Pure (unit-tested in Node).
 */
import type { ConnectionConfig } from "../../bindings.ts";

/** When each connection was last opened on this Mac, as `Date.now()` gave it. */
export type OpenedAt = Readonly<Record<string, number>>;

export interface Section {
  /** `null`: one list without a heading. */
  name: string | null;
  items: ConnectionConfig[];
}

const compare = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

export function matchesConnection(connection: ConnectionConfig, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return true;
  return [
    connection.name,
    connection.host,
    connection.database,
    connection.user,
    connection.group ?? "",
  ].some((value) => value.toLowerCase().includes(wanted));
}

export function sectionsOf(connections: ConnectionConfig[], openedAt: OpenedAt): Section[] {
  const byUse = (a: ConnectionConfig, b: ConnectionConfig) =>
    (openedAt[b.id] ?? 0) - (openedAt[a.id] ?? 0) || compare(a.name, b.name);
  const groups = new Map<string, ConnectionConfig[]>();
  for (const connection of connections) {
    const group = connection.group ?? "";
    groups.set(group, [...(groups.get(group) ?? []), connection]);
  }
  const rest = groups.get("");
  groups.delete("");
  const sections: Section[] = [...groups.entries()]
    .sort(([a], [b]) => compare(a, b))
    .map(([name, items]) => ({ name, items: items.sort(byUse) }));
  if (rest) sections.push({ name: groups.size > 0 ? "Other" : null, items: rest.sort(byUse) });
  return sections;
}

/** The connection to have ready: the one opened last, else the first on screen. */
export function readyConnection(sections: Section[], openedAt: OpenedAt): string | null {
  const all = sections.flatMap((s) => s.items);
  let ready = all[0];
  for (const connection of all) {
    if ((openedAt[connection.id] ?? 0) > (openedAt[ready?.id ?? ""] ?? 0)) ready = connection;
  }
  return ready?.id ?? null;
}
