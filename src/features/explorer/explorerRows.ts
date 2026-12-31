import type { ColorTag, ConnectionConfig, DbObject } from "@/bindings";
import { fuzzyMatch } from "../../lib/fuzzy.ts";
import { isAbout, type Bookmark } from "../bookmarks/bookmark.ts";
import { buildRows, isOpenable, type GroupId, type TreeRow } from "../sidebar/treeRows.ts";

/** One line of the explorer. `depth` is how far it is indented (environments are 0). */
export type ExplorerRow =
  | {
      type: "environment";
      key: string;
      label: string;
      color: ColorTag;
      count: number;
      collapsed: boolean;
    }
  | { type: "connection"; key: string; connection: ConnectionConfig; expanded: boolean }
  | { type: "database"; key: string; name: string; count: number }
  | { type: "schema"; key: string; name: string; current: boolean; expanded: boolean }
  | { type: "note"; key: string; text: string; failed: boolean }
  | (Extract<TreeRow, { type: "group" }> & { key: string })
  | Extract<TreeRow, { type: "object" }>
  | {
      type: "bookmark";
      key: string;
      bookmark: Bookmark;
      indices: number[];
      /** Not under its table, which is named instead: the list is filtered. */
      apart: boolean;
    };

export interface ExplorerInput {
  connections: readonly ConnectionConfig[];
  activeId: string | null;
  /** What the front connection holds; `null` while no connection is in front. */
  front: {
    database: string | null;
    databaseCount: number;
    schemas: readonly string[];
    schema: string | null;
    objects: readonly DbObject[];
    bookmarks: readonly Bookmark[];
    /** Shown in place of the objects: loading, or why they could not be read. */
    note: { text: string; failed: boolean } | null;
  } | null;
  query: string;
  /** Keys of the environments, connections, schemas and groups the person closed. */
  closed: ReadonlySet<string>;
}

const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const OTHER = "Other";
/** How careful each colour asks a person to be: an environment shows its most careful one. */
const CAREFUL: ColorTag[] = ["none", "green", "yellow", "red"];

export const environmentKey = (label: string) => `env:${label}`;
export const connectionKey = (id: string) => `conn:${id}`;
export const bookmarkKey = (id: string) => `bookmark:${id}`;
export const schemaRowKey = (name: string) => `schema:${name}`;
export const groupKey = (id: GroupId) => `group:${id}`;

/** Saved connections by their group (PROD, STAGING, LOCAL), A to Z, those without one last. */
export function environments(connections: readonly ConnectionConfig[]) {
  const found = new Map<string, ConnectionConfig[]>();
  for (const connection of connections) {
    const label = connection.group?.trim().toUpperCase() || OTHER;
    found.set(label, [...(found.get(label) ?? []), connection]);
  }
  return [...found]
    .sort(([a], [b]) => Number(a === OTHER) - Number(b === OTHER) || compare(a, b))
    .map(([label, items]) => ({
      // With no groups at all "Other" would be other than nothing.
      label: label === OTHER && found.size === 1 ? "Connections" : label,
      color: items.reduce<ColorTag>(
        (worst, c) => (CAREFUL.indexOf(c.color) > CAREFUL.indexOf(worst) ? c.color : worst),
        "none",
      ),
      items: items.sort((a, b) => compare(a.name, b.name)),
    }));
}

/**
 * The flat list the explorer draws: environments, their connections and, under the one in front,
 * its database, schemas and objects. With a query: the matching connections, and the matching
 * objects of the schema being browsed, everything open.
 */
export function buildExplorer(input: ExplorerInput): ExplorerRow[] {
  const { connections, activeId, front, closed } = input;
  const query = input.query.trim();
  const rows: ExplorerRow[] = [];

  for (const environment of environments(connections)) {
    const inside: ExplorerRow[] = [];
    let shown = 0;
    for (const connection of environment.items) {
      const active = connection.id === activeId;
      const key = connectionKey(connection.id);
      const expanded = active && (query !== "" || !closed.has(key));
      const children = expanded && front ? frontRows(front, query, closed) : [];
      const named = query === "" || fuzzyMatch(query, connection.name) !== null;
      if (!named && children.length === 0) continue;
      shown += 1;
      inside.push({ type: "connection", key, connection, expanded }, ...children);
    }
    if (shown === 0) continue;
    const key = environmentKey(environment.label);
    const collapsed = query === "" && closed.has(key);
    rows.push({
      type: "environment",
      key,
      label: environment.label,
      color: environment.color,
      count: shown,
      collapsed,
    });
    if (!collapsed) rows.push(...inside);
  }
  return rows;
}

const bookmarkRow = (bookmark: Bookmark, indices: number[] = [], apart = false) => ({
  type: "bookmark" as const,
  key: bookmarkKey(bookmark.id),
  bookmark,
  indices,
  apart,
});

function frontRows(
  front: NonNullable<ExplorerInput["front"]>,
  query: string,
  closed: ReadonlySet<string>,
): ExplorerRow[] {
  const closedGroups = new Set(
    [...closed].flatMap((key) => (key.startsWith("group:") ? [key.slice(6) as GroupId] : [])),
  );
  const objects = buildRows(front.objects, query, closedGroups).flatMap((row): ExplorerRow[] => {
    if (row.type === "group") return [{ ...row, key: groupKey(row.id) }];
    if (query !== "" || !isOpenable(row.object.kind)) return [row];
    const own = front.bookmarks.filter((b) => isAbout(b, row.object));
    return [row, ...own.map((bookmark) => bookmarkRow(bookmark))];
  });
  // The path to a match is already known; only the matches themselves are news.
  if (query !== "") {
    const found = front.bookmarks.flatMap((bookmark) => {
      const match = bookmark.schema === front.schema && fuzzyMatch(query, bookmark.name);
      return match ? [{ bookmark, ...match }] : [];
    });
    found.sort((a, b) => b.score - a.score);
    return [...objects, ...found.map((f) => bookmarkRow(f.bookmark, f.indices, true))];
  }

  const rows: ExplorerRow[] = [];
  if (front.database !== null) {
    rows.push({
      type: "database",
      key: "database",
      name: front.database,
      count: front.databaseCount,
    });
  }
  const problem: ExplorerRow[] = front.note ? [{ type: "note", key: "note", ...front.note }] : [];
  if (front.schemas.length === 0) return [...rows, ...problem];

  for (const name of front.schemas) {
    const current = name === front.schema;
    const key = schemaRowKey(name);
    const expanded = current && !closed.has(key);
    rows.push({ type: "schema", key, name, current, expanded });
    if (!expanded) continue;
    if (front.note) rows.push(...problem);
    else if (objects.length > 0) rows.push(...objects);
    else rows.push({ type: "note", key: "note", text: "This schema is empty.", failed: false });
  }
  return rows;
}
