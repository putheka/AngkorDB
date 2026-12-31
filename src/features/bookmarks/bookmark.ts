/**
 * Bookmarks: how a table was filtered, sorted and laid out, kept under a name (ANG-184). Not
 * called "views" anywhere: those are something else in Postgres. Pure; no alias imports
 * (unit-tested in Node).
 */
import type { Filter, FilterOp, ObjectKind, SortSpec } from "../../bindings.ts";
import { literal } from "../../lib/literal.ts";
import { qualifiedName, quoteIdent } from "../../lib/sql.ts";
import type { TypeKind } from "../grid/columnHeader.ts";
import { visibleColumns, type ColumnLayout } from "../grid/columns.ts";
import { conditionText } from "../grid/filters.ts";
import { cutText } from "../../lib/cutText.ts";

/** What the rows are fetched with. */
export interface AppliedFilter {
  filters: Filter[];
  rawWhere: string | null;
}

/** What a bookmark keeps, and what a table tab can be compared with. */
export interface Arrangement {
  filter: AppliedFilter;
  sort: SortSpec[];
  layout: ColumnLayout;
}

export interface Bookmark extends Arrangement {
  id: string;
  name: string;
  schema: string;
  table: string;
  objectKind: ObjectKind;
  /** The columns it showed when it was saved, to say later which are gone. */
  shown: string[];
}

export interface TableRef {
  schema: string;
  name: string;
}

export const isAbout = (bookmark: Bookmark, { schema, name }: TableRef) =>
  bookmark.schema === schema && bookmark.table === name;

/** The names of the columns a layout shows, in order. */
export const shownColumns = (names: readonly string[], layout: ColumnLayout): string[] =>
  visibleColumns(
    names.map((name) => ({ name, typeOid: 0, typeName: "" })),
    layout,
  ).map((v) => v.column.name);

// ---- columns that are gone --------------------------------------------------------------------

export interface MissingColumn {
  name: string;
  filtered: boolean;
  sorted: boolean;
}

/** The columns a bookmark was about that the table no longer has. */
export function missingColumns(bookmark: Bookmark, names: readonly string[]): MissingColumn[] {
  const there = new Set(names);
  const filtered = new Set(bookmark.filter.filters.map((f) => f.column));
  const sorted = new Set(bookmark.sort.map((s) => s.column));
  return [...new Set([...filtered, ...sorted, ...bookmark.shown])]
    .filter((name) => !there.has(name))
    .map((name) => ({ name, filtered: filtered.has(name), sorted: sorted.has(name) }));
}

const list = (words: readonly string[]): string =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;

/** Names said one by one; the rest are counted. */
const NAMED = 3;

/** What is said about them, in one or two sentences. */
export function describeMissing(missing: readonly MissingColumn[]): string {
  const names = missing.map((m) => m.name);
  const said =
    names.length > NAMED
      ? list([...names.slice(0, NAMED), `${names.length - NAMED} more columns`])
      : list(names);
  const uses = [
    ...(missing.some((m) => m.filtered) ? ["filter"] : []),
    ...(missing.some((m) => m.sorted) ? ["sort"] : []),
  ];
  const gone = `${said} ${names.length === 1 ? "is" : "are"} no longer in this table.`;
  return uses.length === 0 ? gone : `${gone} That part of the ${list(uses)} is left out.`;
}

/** Without what can't be asked for any more. The rest stays as it was. */
export function prune<T extends Arrangement>(arrangement: T, names: readonly string[]): T {
  const there = new Set(names);
  const { filter, sort } = arrangement;
  return {
    ...arrangement,
    filter: { ...filter, filters: filter.filters.filter((f) => there.has(f.column)) },
    sort: sort.filter((s) => there.has(s.column)),
  };
}

// ---- changed or not ---------------------------------------------------------------------------

const inOrder = (names: readonly string[]) => [...names].sort();

/** Two arrangements with the same text show the same thing. How wide columns are doesn't count. */
function fingerprint(arrangement: Arrangement, names: readonly string[]): string {
  const { filter, sort, layout } = prune(arrangement, names);
  const there = new Set(names);
  const pinned = layout.pinned.filter((name) => there.has(name));
  const named = layout.named.filter((name) => there.has(name));
  return JSON.stringify([
    // All conditions have to match, so their order says nothing.
    inOrder(filter.filters.map(({ column, op, values }) => JSON.stringify([column, op, values]))),
    filter.rawWhere,
    sort.map(({ column, dir }) => [column, dir]),
    shownColumns(names, layout),
    inOrder(pinned),
    inOrder(named),
  ]);
}

/** Whether what is on screen differs from the bookmark, leaving out columns that are gone. */
export const isChanged = (
  bookmark: Arrangement,
  current: Arrangement,
  names: readonly string[],
): boolean => fingerprint(bookmark, names) !== fingerprint(current, names);

// ---- a name for it ----------------------------------------------------------------------------

const spaced = (name: string) => name.replaceAll(/[_\s]+/g, " ").trim();
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A value that reads as a word before the table: `suspended`, `past_due`; not `true` or `KH-12`. */
const isWord = (value: string) =>
  /^\p{L}[\p{L}_ ]{2,23}$/u.test(value) && !/^(true|false|yes|no|null)$/i.test(value);

function sortWords({ column, dir }: SortSpec, kind: TypeKind): string {
  if (kind === "time") return dir === "desc" ? "newest first" : "oldest first";
  if (kind === "number") return `${dir === "desc" ? "highest" : "lowest"} ${spaced(column)} first`;
  return dir === "desc" ? `by ${spaced(column)}, last first` : `by ${spaced(column)}`;
}

/** More conditions than this make a name too long to read in the sidebar. */
const MAX_PARTS = 2;
export const MAX_NAME = 80;

/** `Suspended users, newest first`, from the filter and the sort. */
export function suggestName(
  table: string,
  { filter, sort }: Pick<Arrangement, "filter" | "sort">,
  kindOf: (column: string) => TypeKind,
  taken: readonly string[] = [],
): string {
  const word = filter.filters.find(
    (f) =>
      f.op === "eq" &&
      ["text", "custom", "other"].includes(kindOf(f.column)) &&
      isWord(f.values[0] ?? ""),
  );
  const rest = filter.filters.filter((f) => f !== word).slice(0, MAX_PARTS);
  const [first] = sort;
  const parts = [
    word ? `${spaced(word.values[0] ?? "").toLowerCase()} ${spaced(table)}` : spaced(table),
    ...rest.map((f) => {
      const text = conditionText(f, kindOf(f.column));
      return text.startsWith(f.column) ? spaced(f.column) + text.slice(f.column.length) : text;
    }),
    ...(filter.rawWhere ? [`where ${filter.rawWhere.replaceAll(/\s+/g, " ")}`] : []),
    ...(first ? [sortWords(first, kindOf(first.column))] : []),
  ];
  const name = capital(parts.join(", "));
  const short = cutText(name, MAX_NAME, MAX_NAME - 1);
  return freeName(short, taken);
}

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** `name`, or `name 2`, `name 3`, … when there is one already. */
function freeName(name: string, taken: readonly string[]): string {
  const used = (candidate: string) => taken.some((t) => sameName(t, candidate));
  if (!used(name)) return name;
  let n = 2;
  while (used(`${name} ${n}`)) n += 1;
  return `${name} ${n}`;
}

/** What is kept, for the window that asks for a name. */
export function describeArrangement(
  { filter, sort, layout }: Arrangement,
  names: readonly string[],
  kindOf: (column: string) => TypeKind,
): { label: string; text: string }[] {
  const conditions = [
    ...filter.filters.map((f) => conditionText(f, kindOf(f.column))),
    ...(filter.rawWhere ? [`WHERE ${filter.rawWhere}`] : []),
  ];
  const shown = shownColumns(names, layout).length;
  return [
    { label: "Filter", text: conditions.length === 0 ? "None" : conditions.join(" and ") },
    {
      label: "Sort",
      text:
        sort.length === 0
          ? "None"
          : sort
              .map((s) => `${s.column} ${s.dir === "desc" ? "descending" : "ascending"}`)
              .join(", "),
    },
    {
      label: "Columns",
      text: shown === names.length ? `All ${shown}` : `${shown} of ${names.length}`,
    },
  ];
}

// ---- as SQL -----------------------------------------------------------------------------------

const COMPARE: Partial<Record<FilterOp, string>> = {
  eq: "=",
  ne: "<>",
  gt: ">",
  ge: ">=",
  lt: "<",
  le: "<=",
};

function conditionSql({ column, op, values }: Filter): string {
  const name = quoteIdent(column);
  const [first = "", second = ""] = values;
  switch (op) {
    case "isNull":
      return `${name} IS NULL`;
    case "isNotNull":
      return `${name} IS NOT NULL`;
    case "in":
      return `${name} IN (${values.map(literal).join(", ")})`;
    case "between":
      return `${name} BETWEEN ${literal(first)} AND ${literal(second)}`;
    // Patterns are matched against the text of a value, whatever its type.
    case "like":
      return `${name}::text LIKE ${literal(first)}`;
    case "iLike":
      return `${name}::text ILIKE ${literal(first)}`;
    default:
      return `${name} ${COMPARE[op] ?? "="} ${literal(first)}`;
  }
}

/** The words `WHERE` and `;` are taken off, as the table does before it asks. */
const bareWhere = (text: string) =>
  text
    .trim()
    .replace(/[;\s]+$/, "")
    .replace(/^where\s+/i, "");

/** The statement that gives the same rows and columns, to go on from in a query tab. */
export function toSql(
  { schema, name }: TableRef,
  arrangement: Arrangement,
  names: readonly string[],
  limit: number,
): string {
  const { filter, sort, layout } = prune(arrangement, names);
  const shown = shownColumns(names, layout);
  const plain =
    shown.length === 0 || (shown.length === names.length && shown.every((c, i) => c === names[i]));
  const raw = filter.rawWhere ? bareWhere(filter.rawWhere) : "";
  const conditions = [
    ...filter.filters.map(conditionSql),
    // A comment at its end would take the bracket with it.
    ...(raw ? [raw.includes("--") ? `(${raw}\n)` : `(${raw})`] : []),
  ];
  return [
    `SELECT ${plain ? "*" : shown.map(quoteIdent).join(", ")}`,
    `FROM ${qualifiedName(schema, name)}`,
    ...(conditions.length > 0 ? [`WHERE ${conditions.join("\n  AND ")}`] : []),
    ...(sort.length > 0
      ? [
          `ORDER BY ${sort.map((s) => `${quoteIdent(s.column)}${s.dir === "desc" ? " DESC" : ""}`).join(", ")}`,
        ]
      : []),
    `LIMIT ${limit};`,
  ].join("\n");
}
