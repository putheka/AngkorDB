/**
 * What a result is called in its tab: the comment above its statement, else what the statement
 * reads (`users`, `orders by month`). Pure (unit-tested in Node).
 */
import { tablesIn, tokenize, type Token } from "./completion/analyze.ts";
import { cutText } from "../../lib/cutText.ts";

const LONGEST = 40;

const cut = (text: string) => cutText(text, LONGEST, LONGEST - 1);

/**
 * The comment right above a statement, given everything between the statement before and its
 * first word. One that is followed by an empty line belongs to something else.
 */
function commentAbove(gap: string): string | null {
  const block = /\/\*((?:(?!\*\/)[\s\S])*)\*\/[^\S\n]*\n?[^\S\n]*$/.exec(gap);
  const line = /(?:^|\n)[^\S\n]*--([^\n]*)\n[^\S\n]*$/.exec(gap);
  // Lines drawn with dashes, stars or equal signs say nothing.
  const text = (block?.[1]?.trim().split("\n")[0] ?? line?.[1] ?? "")
    .replace(/^[\s\-=*#]+|[\s\-=*#]+$/g, "")
    .replace(/\s+/g, " ");
  return text === "" ? null : text;
}

/** The tokens outside every pair of parentheses; what is inside one is left out with it. */
function outside(tokens: readonly Token[]): Token[] {
  let depth = 0;
  return tokens.filter((t) => {
    if (t.type === "open") return depth++ === 0;
    if (t.type === "close") return --depth === 0;
    return depth === 0;
  });
}

const isWord = (t: Token | undefined, value: string) => t?.type === "word" && t.value === value;
const isName = (t: Token | undefined) => t?.type === "word" || t?.type === "quoted";

/** Split at the commas that are not inside parentheses. */
function items(tokens: readonly Token[]): Token[][] {
  const found: Token[][] = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (t.type === "open") depth++;
    if (t.type === "close") depth--;
    if (t.type === "comma" && depth === 0) found.push([]);
    else found.at(-1)?.push(t);
  }
  return found;
}

/** Where the word `value` stands outside parentheses, from `from` on; -1 when it doesn't. */
function indexOf(tokens: readonly Token[], value: string, from = 0): number {
  let depth = 0;
  for (let i = from; i < tokens.length; i++) {
    const t = tokens[i];
    if (t?.type === "open") depth++;
    else if (t?.type === "close") depth--;
    else if (depth === 0 && isWord(t, value)) return i;
  }
  return -1;
}

/** What a column of the select list is called: its alias, or the last name in it. */
const calledBy = (item: readonly Token[]): string | null => {
  const last = item.at(-1);
  if (isName(last)) return last?.value ?? null;
  // `date(created_at)`: the function without an alias is what Postgres calls it too.
  return item[0]?.type === "word" ? item[0].value : null;
};

const sameTokens = (a: readonly Token[], b: readonly Token[]) =>
  a.length === b.length && a.every((t, i) => t.value === b[i]?.value);

/** `status, month` for `GROUP BY status, 2`; `null` without a GROUP BY that can be read. */
function groupedBy(sql: string, tokens: readonly Token[]): string | null {
  const group = indexOf(tokens, "group");
  if (group === -1 || !isWord(tokens[group + 1], "by")) return null;
  const ends = ["having", "order", "limit", "offset", "window", "union", "fetch", "for"]
    .map((word) => indexOf(tokens, word, group))
    .filter((at) => at !== -1);
  const select = indexOf(tokens, "select");
  const from = indexOf(tokens, "from", select);
  const columns = items(tokens.slice(select + 1, from === -1 ? undefined : from));

  const names = items(tokens.slice(group + 2, ends.length > 0 ? Math.min(...ends) : undefined)).map(
    (item) => {
      const [first, last] = [item[0], item.at(-1)];
      if (!first || !last) return null;
      const place = /^\d+$/.exec(sql.slice(first.start, last.end));
      if (place) return calledBy(columns[Number(place[0]) - 1] ?? []);
      // The same expression in the select list may have a better name there.
      const same = columns.find((c) => sameTokens(c.slice(0, item.length), item));
      return calledBy(same ?? item);
    },
  );
  const known = names.filter((name) => name !== null);
  return known.length === 0 || known.length < names.length
    ? null
    : known.length > 2
      ? `${known.slice(0, 2).join(", ")}, …`
      : known.join(", ");
}

/** What a statement is about, without looking at its comments. `null` when nothing says it. */
export function subjectOf(sql: string): string | null {
  const tokens = tokenize(sql);
  const top = outside(tokens);
  if (isWord(top[0], "show")) return top[1]?.value ?? null;
  // Its own FROM first; one inside parentheses only when there is no other.
  const table = tablesIn(top)[0] ?? tablesIn(tokens)[0];
  if (!table) {
    // `select now()`, `select set_config(…)`: what Postgres would call the only column.
    const columns = isWord(top[0], "select") ? items(tokens.slice(1)) : [];
    const only = columns.length === 1 ? columns[0]?.filter((t) => t.type !== "semi") : undefined;
    return only && isName(only[0]) ? calledBy(only) : null;
  }
  const group = groupedBy(sql, tokens);
  return group ? `${table.name} by ${group}` : table.name;
}

/** The name of a statement at `range` in what was run; `before` is where the one before it ends. */
export function resultName(
  sql: string,
  range: { start: number; end: number },
  before = 0,
): string | null {
  const text = sql.slice(range.start, range.end);
  const first = range.start + (tokenize(text)[0]?.start ?? 0);
  let gap = sql.slice(Math.min(before, first), first);
  // What stands behind the statement before, on its line, is about that one.
  if (before > 0) gap = gap.slice(gap.includes("\n") ? gap.indexOf("\n") : gap.length);
  const name = commentAbove(gap) ?? subjectOf(text);
  return name === null ? null : cut(name);
}

/** The same names told apart: `users`, `users 2`. Those without one are "Result 1", by place. */
export function tellApart(names: readonly (string | null)[]): string[] {
  const taken = new Set<string>();
  return names.map((name, i) => {
    const plain = name ?? `Result ${i + 1}`;
    let own = plain;
    for (let n = 2; taken.has(own); n++) own = `${plain} ${n}`;
    taken.add(own);
    return own;
  });
}
