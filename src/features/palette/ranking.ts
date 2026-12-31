/**
 * One list for everything ⌘K finds: scopes, and how results of different kinds are put in one
 * order. Pure; no alias imports (unit-tested in Node).
 */
import { nearMatch, withoutPoorGuesses } from "../../lib/fuzzy.ts";

/** What the search is narrowed to; `all` is everything but columns. */
export type Scope = "all" | "tables" | "commands" | "databases" | "columns";

const PREFIXES: Readonly<Record<string, Scope>> = {
  ">": "commands",
  "@": "databases",
  "#": "columns",
};

/** What typing or pasting `text` means: `>exp` is `exp` among the commands. */
export function readScope(scope: Scope, text: string): { scope: Scope; query: string } {
  const next = PREFIXES[text.charAt(0)];
  return next ? { scope: next, query: text.slice(1).trimStart() } : { scope, query: text };
}

export type Kind =
  | "object"
  | "tab"
  | "bookmark"
  | "query"
  | "notebook"
  | "command"
  | "setting"
  | "database"
  | "schema"
  | "connection"
  | "column";

/** Which one goes first when two match equally well. */
const ORDER: readonly Kind[] = [
  "object",
  "tab",
  "bookmark",
  "query",
  "notebook",
  "command",
  "setting",
  "database",
  "schema",
  "connection",
  "column",
];

/** An item that matched the search, with the letters to draw in bold. */
export interface Hit<T> {
  item: T;
  indices: number[];
  score: number;
  /** Found with a typo. */
  guess?: boolean;
}

export interface Rankable {
  kind: Kind;
  label: string;
  /** What its use is remembered by. */
  id?: string;
}

const NO_BOOSTS: ReadonlyMap<string, number> = new Map();

const byRank = (a: Hit<Rankable>, b: Hit<Rankable>) =>
  b.score - a.score || ORDER.indexOf(a.item.kind) - ORDER.indexOf(b.item.kind);

/**
 * The items whose label matches, best first; `boost` is what their use adds. An empty query keeps
 * everything in its order.
 */
export function rank<T extends Rankable>(
  items: readonly T[],
  query: string,
  boost: ReadonlyMap<string, number> = NO_BOOSTS,
): Hit<T>[] {
  const needle = query.trim();
  if (needle === "") return items.map((item) => ({ item, indices: [], score: 0 }));
  const hits: Hit<T>[] = [];
  for (const item of items) {
    const found = nearMatch(needle, item.label);
    if (!found) continue;
    const { indices, guess } = found;
    const score = found.score + (boost.get(item.id ?? "") ?? 0);
    hits.push({ item, indices, score, guess });
  }
  return withoutPoorGuesses(hits).sort(byRank);
}

/**
 * Lists of hits as one, best first. A table called exactly what was typed is on top, followed by
 * `about`: what can be done with it.
 */
export function mergeHits<T extends Rankable>(
  lists: readonly (readonly Hit<T>[])[],
  query: string,
  about: readonly T[],
  limit: number,
): Hit<T>[] {
  const all = withoutPoorGuesses(lists.flat()).sort(byRank);
  const needle = query.trim().toLowerCase();
  const isExact = ({ item }: Hit<T>) =>
    item.kind === "object" && item.label.toLowerCase() === needle;
  const exact = all.filter(isExact);
  const extra = exact.length === 0 ? [] : about.map((item) => ({ item, indices: [], score: 0 }));
  return [...exact, ...extra, ...all.filter((hit) => !isExact(hit))].slice(0, limit);
}

export interface ColumnItem extends Rankable {
  kind: "column";
  schema: string;
  table: string;
  typeName: string;
}

/**
 * Columns matching `query`, best first; with a dot (`users.em`) the table is matched too. A
 * database can have 100,000 columns, so only the best `limit` are sorted by name.
 */
export function matchColumns(
  columns: readonly ColumnItem[],
  query: string,
  limit: number,
): Hit<ColumnItem>[] {
  const needle = query.trim();
  const dot = needle.lastIndexOf(".");
  if (dot < 0) return rank(columns, needle).slice(0, limit);
  const table = needle.slice(0, dot).toLowerCase();
  const inTables = columns.filter(
    (c) =>
      c.table.toLowerCase().startsWith(table) ||
      `${c.schema}.${c.table}`.toLowerCase().startsWith(table),
  );
  return rank(inTables, needle.slice(dot + 1)).slice(0, limit);
}
