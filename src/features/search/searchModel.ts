/**
 * What the "Search everywhere" tab asks and shows (ANG-103): the form, what to send, how far the
 * search is, the results with retries merged in, and which rows to open. Pure; only type imports
 * from aliases (unit-tested in Node).
 */
import type {
  RowMatch,
  SkippedTable,
  TableMatch,
  TableProblem,
  ValueMatch,
  ValueSearchRequest,
  ValueSearchStatus,
} from "@/bindings";

export interface SearchForm {
  value: string;
  mode: ValueMatch;
  caseSensitive: boolean;
  includeJson: boolean;
  /** Only these tables. All of them when empty. */
  tables: string[];
}

export const DEFAULT_FORM: SearchForm = {
  value: "",
  mode: "contains",
  caseSensitive: false,
  includeJson: false,
  tables: [],
};

/** Time one table is given when it is searched again after running out of it. */
export const RETRY_TIMEOUT_MS = 60_000;

/** `column = value`, as the grid's filter wants it. */
export interface Condition {
  column: string;
  value: string;
}

/** A cell is cut at this many characters by the backend: it can't be filtered on. */
const CELL_LIMIT = 200;

/** Why the search can't start, or `null`. */
export function formProblem(form: SearchForm): string | null {
  if (form.value.trim() === "") return "Type a value to look for.";
  if (form.value.includes("\0")) return "The value can't contain a null character.";
  if ([...form.value].length > 1000) return "The value can be at most 1,000 characters.";
  return null;
}

export function toRequest(
  schema: string,
  form: SearchForm,
  only?: { tables: string[]; tableTimeoutMs: number },
): ValueSearchRequest {
  return {
    schema,
    value: form.value,
    mode: form.mode,
    caseSensitive: form.caseSensitive,
    includeJson: form.includeJson,
    tables: only?.tables ?? form.tables,
    tableTimeoutMs: only?.tableTimeoutMs ?? null,
  };
}

/** How far a search is, 0 to 1, for the bar. */
export function fraction(status: Pick<ValueSearchStatus, "tablesDone" | "tablesTotal">): number {
  return status.tablesTotal > 0 ? Math.min(1, status.tablesDone / status.tablesTotal) : 0;
}

export interface Retry {
  id: string;
  table: string;
}

export interface Merged {
  matches: TableMatch[];
  problems: TableProblem[];
  /** A search or one of its retries is still running. */
  running: boolean;
}

/**
 * The search and its retries as one result: a retried table leaves the problems as soon as its
 * retry has run, and its matches come last. Nothing that is on screen ever moves: matches are in
 * the order they were found.
 */
export function mergeResults(
  base: ValueSearchStatus | undefined,
  retries: { table: string; status: ValueSearchStatus | undefined }[],
): Merged {
  const finished = (s: ValueSearchStatus | undefined) => s !== undefined && s.state !== "running";
  const retried = new Set(retries.filter((r) => finished(r.status)).map((r) => r.table));
  const matches = [...(base?.matches ?? [])];
  const problems = (base?.problems ?? []).filter((p) => !retried.has(p.table));
  for (const { status } of retries) {
    if (!status || status.state === "running") continue;
    matches.push(...status.matches);
    problems.push(...status.problems);
  }
  return {
    matches,
    problems,
    running: base?.state === "running" || retries.some((r) => r.status?.state === "running"),
  };
}

/** What to filter a table on to show exactly this row, or `null` when nothing can say which. */
export function openCondition(table: TableMatch, row: RowMatch): Condition[] | null {
  const keys = table.keyColumns;
  if (keys.length > 0) {
    if (row.key.length !== keys.length) return null;
    const conditions: Condition[] = [];
    for (const [i, column] of keys.entries()) {
      const value = row.key[i];
      if (value === null || value === undefined) return null;
      conditions.push({ column, value });
    }
    return conditions;
  }
  // No primary key: the cell that matched, unless it was cut short.
  const cell = row.cells[0];
  return cell && [...cell.value].length < CELL_LIMIT
    ? [{ column: cell.column, value: cell.value }]
    : null;
}

/** "id = 1", "order_id = 3, line_no = 2", or nothing for a table without a key. */
export function keyText(table: TableMatch, row: RowMatch): string {
  return table.keyColumns.map((column, i) => `${column} = ${row.key[i] ?? "NULL"}`).join(", ");
}

/** "3 rows", "1,000+ rows", "1 row". */
export function rowsText(table: Pick<TableMatch, "rows" | "more">): string {
  const n = table.rows.toLocaleString("en-US");
  return table.more ? `${n}+ rows` : `${n} ${table.rows === 1 ? "row" : "rows"}`;
}

export interface Piece {
  text: string;
  hit: boolean;
}

/** `text` cut into the parts that are the searched value and the parts that are not. */
export function pieces(
  text: string,
  value: string,
  mode: ValueMatch,
  caseSensitive: boolean,
): Piece[] {
  const needle = value.trim() === "" ? "" : value;
  if (mode === "exact" || needle === "") return [{ text, hit: true }];
  const [haystack, search] = caseSensitive
    ? [text, needle]
    : [text.toLowerCase(), needle.toLowerCase()];
  // Lower-casing can change a text's length (some scripts): then positions don't line up.
  if (haystack.length !== text.length || search.length !== needle.length) {
    return [{ text, hit: true }];
  }
  const out: Piece[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(search, from);
    if (at === -1) break;
    if (at > from) out.push({ text: text.slice(from, at), hit: false });
    out.push({ text: text.slice(at, at + needle.length), hit: true });
    from = at + needle.length;
  }
  if (out.length === 0) return [{ text, hit: true }];
  if (from < text.length) out.push({ text: text.slice(from), hit: false });
  return out;
}

/** The tables it looked at: all of them, or after Stop or a lost connection those it got to. */
const tablesReached = (status: ValueSearchStatus): number =>
  status.state === "cancelled" || status.state === "failed"
    ? status.tablesDone
    : status.tablesTotal;

/** One line under the results: what was searched. */
export function summary(status: ValueSearchStatus, found: number, notSearched = 0): string {
  const total = status.tablesTotal.toLocaleString("en-US");
  const reached = tablesReached(status);
  const all = reached >= status.tablesTotal && notSearched === 0;
  const searched = Math.max(0, reached - notSearched).toLocaleString("en-US");
  const parts = [
    !all
      ? `${searched} of ${total} tables searched`
      : `${total} ${status.tablesTotal === 1 ? "table" : "tables"} searched`,
  ];
  if (status.skipped.length > 0) {
    parts.push(`${status.skipped.length.toLocaleString("en-US")} skipped`);
  }
  parts.push(found === 0 ? "nothing found" : `found in ${found}`);
  return parts.join(" · ");
}

/** "app_settings and 2 others have no column that could hold it", one sentence for each reason. */
export function skippedText(skipped: readonly SkippedTable[]): string[] {
  const say = (reason: SkippedTable["reason"], one: string, several: string) => {
    const names = skipped.filter((s) => s.reason === reason).map((s) => s.table);
    if (names.length === 0) return [];
    return [`${names.join(", ")}: ${names.length === 1 ? one : several}.`];
  };
  return [
    ...say("notAllowed", "your role may not read it", "your role may not read them"),
    ...say(
      "noColumn",
      "it has no column that could hold this value",
      "they have no column that could hold this value",
    ),
  ];
}

/** "Nothing in public holds “x”. 8 tables were searched." */
export function nothingText(schema: string, value: string, status: ValueSearchStatus): string {
  const n = tablesReached(status);
  if (n < status.tablesTotal) {
    const total = status.tablesTotal.toLocaleString("en-US");
    return `“${value}” was not in the ${n.toLocaleString("en-US")} of ${total} tables of ${schema} searched so far.`;
  }
  const searched =
    n === 0
      ? "No table has a column that could hold it."
      : `${n.toLocaleString("en-US")} ${n === 1 ? "table was" : "tables were"} searched.`;
  return `Nothing in ${schema} holds “${value}”. ${searched}`;
}
