/**
 * Where is the cursor in a SQL statement, and which tables does the statement use? (ANG-30)
 *
 * Not a SQL parser: it looks at the words around the cursor, which is what completion needs and
 * works on half-typed text. Pure functions with no imports, so they run under Node tests.
 */

export interface TableRef {
  /** `null` when the name was written without a schema. */
  schema: string | null;
  name: string;
  alias: string | null;
}

export type CompletionContext =
  /** After `alias.` or `schema.table.`: the names that live inside the qualifier. */
  | { kind: "member"; from: number; prefix: string; qualifier: string[]; scope: TableRef[] }
  /**
   * Where a table is expected: after FROM, JOIN, INTO, UPDATE. After a JOIN, `joinTo` has the
   * tables that came before it.
   */
  | { kind: "table"; from: number; prefix: string; scope: TableRef[]; joinTo: TableRef[] }
  /** Anywhere else in a statement: columns, functions, keywords. */
  | {
      kind: "expression";
      from: number;
      prefix: string;
      scope: TableRef[];
      /** Right after `column =` or in `column IN (…)`: the column, `["u", "status"]`. */
      comparedTo: string[] | null;
      /** Right after `JOIN table ON`: that table, and the ones before it. */
      joining: { table: TableRef; to: TableRef[] } | null;
      /** After a table's name or AS: the person is making up a name. */
      naming: boolean;
    }
  /** Inside the quotes of a string that a column is compared with. */
  | {
      kind: "value";
      from: number;
      prefix: string;
      scope: TableRef[];
      comparedTo: string[];
      /** The closing quote is there already. */
      closed: boolean;
    }
  | { kind: "none" };

export interface Token {
  type: "word" | "quoted" | "dot" | "comma" | "open" | "close" | "semi" | "other";
  /** A word lower-cased, a quoted name without its quotes and doubled quotes. */
  value: string;
  start: number;
  end: number;
}

/** Words, quoted names and punctuation. Comments and strings are skipped (they can't be names). */
export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql.charAt(i);
    if (/\s/.test(c)) {
      i++;
    } else if (c === "-" && sql.charAt(i + 1) === "-") {
      while (i < n && sql.charAt(i) !== "\n") i++;
    } else if (c === "/" && sql.charAt(i + 1) === "*") {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else i++;
      }
    } else if (c === "'") {
      i++;
      while (i < n) {
        if (sql.charAt(i) === "'") {
          if (sql.charAt(i + 1) === "'") i += 2;
          else {
            i++;
            break;
          }
        } else i++;
      }
    } else if (c === '"') {
      const start = i;
      i++;
      let value = "";
      while (i < n) {
        if (sql.charAt(i) === '"') {
          if (sql.charAt(i + 1) === '"') {
            value += '"';
            i += 2;
          } else {
            i++;
            break;
          }
        } else value += sql.charAt(i++);
      }
      tokens.push({ type: "quoted", value, start, end: i });
    } else if (c === "$" && /^\$[A-Za-z_]*\$/.test(sql.slice(i, i + 40))) {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 40))?.[0] ?? "$$";
      const close = sql.indexOf(tag, i + tag.length);
      i = close < 0 ? n : close + tag.length;
    } else if (/[A-Za-z_\u0080-￿]/.test(c)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$\u0080-￿]/.test(sql.charAt(i))) i++;
      tokens.push({ type: "word", value: sql.slice(start, i).toLowerCase(), start, end: i });
    } else {
      const type =
        c === "."
          ? "dot"
          : c === ","
            ? "comma"
            : c === "("
              ? "open"
              : c === ")"
                ? "close"
                : c === ";"
                  ? "semi"
                  : "other";
      tokens.push({ type, value: c, start: i, end: i + 1 });
      i++;
    }
  }
  return tokens;
}

/** Words that can follow a table name without being its alias. */
const NOT_AN_ALIAS = new Set([
  "where",
  "on",
  "join",
  "inner",
  "left",
  "right",
  "full",
  "cross",
  "natural",
  "outer",
  "using",
  "group",
  "order",
  "limit",
  "offset",
  "having",
  "union",
  "intersect",
  "except",
  "returning",
  "set",
  "values",
  "select",
  "window",
  "for",
  "lateral",
  "fetch",
  "from",
  "into",
  "as",
  "and",
  "or",
  "not",
  "with",
  "default",
  "tablesample",
  "only",
]);

/** Keywords after which a table name is expected. */
const TABLE_KEYWORDS = new Set(["from", "join", "into", "update", "table", "only", "using"]);

const isName = (t: Token | undefined): t is Token => t?.type === "word" || t?.type === "quoted";

/** The tables a statement reads or writes, with the aliases it gives them. */
export function tablesIn(tokens: readonly Token[]): TableRef[] {
  const refs: TableRef[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const keyword = tokens[k];
    if (
      keyword?.type !== "word" ||
      !["from", "join", "update", "into", "using"].includes(keyword.value)
    ) {
      continue;
    }
    // `DELETE FROM`, `INSERT INTO`, `FROM a, b, c`: names separated by commas (only after FROM / USING).
    let at = k + 1;
    for (;;) {
      if (tokens[at]?.type === "word" && tokens[at]?.value === "only") at++;
      const first = tokens[at];
      if (!isName(first) || (first.type === "word" && NOT_AN_ALIAS.has(first.value))) break;
      let schema: string | null = null;
      let name = first.value;
      at++;
      if (tokens[at]?.type === "dot" && isName(tokens[at + 1])) {
        schema = name;
        name = tokens[at + 1]?.value ?? name;
        at += 2;
      }
      let alias: string | null = null;
      if (tokens[at]?.type === "word" && tokens[at]?.value === "as" && isName(tokens[at + 1])) {
        alias = tokens[at + 1]?.value ?? null;
        at += 2;
      } else if (
        isName(tokens[at]) &&
        !(tokens[at]?.type === "word" && NOT_AN_ALIAS.has(tokens[at]?.value ?? ""))
      ) {
        alias = tokens[at]?.value ?? null;
        at++;
      }
      refs.push({ schema, name, alias });
      const listy = keyword.value === "from" || keyword.value === "using";
      if (listy && tokens[at]?.type === "comma") at++;
      else break;
    }
  }
  return refs;
}

/** The tokens of the statement the cursor is in (between the `;` before and the one after). */
function statementAround(all: readonly Token[], cursor: number): Token[] {
  let start = 0;
  let end = all.length;
  for (let i = 0; i < all.length; i++) {
    const t = all[i];
    if (t?.type !== "semi") continue;
    if (t.end <= cursor) start = i + 1;
    else {
      end = i;
      break;
    }
  }
  return all.slice(start, end);
}

/** What the cursor is doing in `sql`, for choosing what to suggest. */
export function analyze(sql: string, cursor: number): CompletionContext {
  // Inside a comment nothing is completed, and in a string only what its column can hold.
  const open = openAt(sql.slice(0, cursor));
  if (open?.kind === "comment") return { kind: "none" };
  if (open?.kind === "string") {
    const before = statementAround(tokenize(sql.slice(0, open.start)), open.start);
    const comparedTo = comparedColumn(before, before.length);
    if (!comparedTo) return { kind: "none" };
    const from = open.start + 1;
    return {
      kind: "value",
      from,
      prefix: sql.slice(from, cursor),
      scope: tablesIn(before),
      comparedTo,
      closed: sql.charAt(cursor) === "'",
    };
  }

  const all = tokenize(sql);
  const statement = statementAround(all, cursor);
  const scope = tablesIn(statement);

  // The word being typed: a name token the cursor is in or right after.
  let index = statement.findIndex((t) => t.start < cursor && cursor <= t.end && isName(t));
  let from = cursor;
  let prefix = "";
  const current = index >= 0 ? statement[index] : undefined;
  if (current) {
    from = current.start;
    prefix = sql.slice(current.start, cursor);
  } else {
    // Between tokens: the new word would go before the first token that starts after the cursor.
    index = statement.findIndex((t) => t.start >= cursor);
    if (index < 0) index = statement.length;
  }

  const prev = statement[index - 1];
  // The name of a fill-in field is made up: `:user_id`, but not `::date`.
  if (prev?.value === ":" && prev.end === from && sql.charAt(prev.start - 1) !== ":") {
    return { kind: "none" };
  }
  if (prev?.type === "dot") {
    const qualifier: string[] = [];
    let at = index - 1;
    while (statement[at]?.type === "dot" && isName(statement[at - 1])) {
      qualifier.unshift(statement[at - 1]?.value ?? "");
      at -= 2;
    }
    return { kind: "member", from, prefix, qualifier, scope };
  }

  if (prev?.type === "word" && TABLE_KEYWORDS.has(prev.value)) {
    const joinTo = prev.value === "join" ? tablesIn(statement.slice(0, index - 1)) : [];
    return { kind: "table", from, prefix, scope, joinTo };
  }
  if (prev?.type === "comma" && listKeyword(statement, index - 1) === "from") {
    return { kind: "table", from, prefix, scope, joinTo: [] };
  }
  const known =
    prev?.type === "word" && prev.value === "on" ? tablesIn(statement.slice(0, index - 1)) : [];
  const table = known.at(-1);
  return {
    kind: "expression",
    from,
    prefix,
    scope,
    comparedTo: comparedColumn(statement, index),
    joining: table && known.length > 1 ? { table, to: known.slice(0, -1) } : null,
    naming: isNaming(statement, index),
  };
}

/** Does the word at `index` follow a table's name, or AS? */
function isNaming(statement: readonly Token[], index: number): boolean {
  let at = index - 1;
  const prev = statement[at];
  if (!isName(prev)) return false;
  if (prev.type === "word") {
    if (prev.value === "as") return true;
    if (NOT_AN_ALIAS.has(prev.value)) return false;
  }
  if (statement[at - 1]?.type === "dot") at -= 2;
  const before = statement[at - 1];
  if (before?.type === "comma") return listKeyword(statement, at - 1) === "from";
  return before?.type === "word" && TABLE_KEYWORDS.has(before.value);
}

/** The column that a value at `index` is compared with: `u.status =`, `status IN ('a',`. */
function comparedColumn(statement: readonly Token[], index: number): string[] | null {
  let at = index - 1;
  const isWord = (t: Token | undefined, value: string) => t?.type === "word" && t.value === value;
  if (statement[at]?.type === "comma" || statement[at]?.type === "open") {
    // Strings are not tokens, so the values before this one are only their commas.
    while (statement[at]?.type === "comma") at--;
    if (statement[at]?.type !== "open" || !isWord(statement[at - 1], "in")) return null;
    at -= 2;
    if (isWord(statement[at], "not")) at--;
  } else {
    let operator = "";
    while (statement[at]?.type === "other" && /^[=<>!]$/.test(statement[at]?.value ?? "")) {
      operator = `${statement[at]?.value ?? ""}${operator}`;
      at--;
    }
    if (!["=", "<>", "!="].includes(operator)) return null;
  }
  const path: string[] = [];
  while (isName(statement[at])) {
    path.unshift(statement[at]?.value ?? "");
    if (statement[at - 1]?.type !== "dot") break;
    at -= 2;
  }
  return path.length > 0 ? path : null;
}

/** The clause keyword a comma belongs to: `FROM a, b` → "from", `SELECT a, b` → "select". */
function listKeyword(statement: readonly Token[], at: number): string | null {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const t = statement[i];
    if (!t) continue;
    if (t.type === "close") depth++;
    else if (t.type === "open") {
      if (depth === 0) return null;
      depth--;
    } else if (t.type === "word" && depth === 0) {
      if (
        [
          "from",
          "select",
          "where",
          "group",
          "order",
          "having",
          "set",
          "values",
          "on",
          "returning",
          "using",
        ].includes(t.value)
      ) {
        return t.value;
      }
    }
  }
  return null;
}

interface Open {
  kind: "string" | "comment";
  /** Where it began. */
  start: number;
}

/** The string or comment that is still open at the end of `text`. */
function openAt(text: string): Open | null {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charAt(i);
    const start = i;
    if (c === "-" && text.charAt(i + 1) === "-") {
      const eol = text.indexOf("\n", i);
      if (eol < 0) return { kind: "comment", start };
      i = eol + 1;
    } else if (c === "/" && text.charAt(i + 1) === "*") {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (text.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (text.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth > 0) return { kind: "comment", start };
    } else if (c === "'") {
      i++;
      let closed = false;
      while (i < n) {
        if (text.charAt(i) === "'") {
          if (text.charAt(i + 1) === "'") i += 2;
          else {
            i++;
            closed = true;
            break;
          }
        } else i++;
      }
      if (!closed) return { kind: "string", start };
    } else if (c === '"') {
      // A quoted name being typed is still a name: completion works inside it.
      i++;
      while (i < n && text.charAt(i) !== '"') i++;
      i++;
    } else if (c === "$" && /^\$[A-Za-z_]*\$/.test(text.slice(i, i + 40))) {
      const tag = /^\$[A-Za-z_]*\$/.exec(text.slice(i, i + 40))?.[0] ?? "$$";
      const close = text.indexOf(tag, i + tag.length);
      // A function's body: nothing in it is completed.
      if (close < 0) return { kind: "comment", start };
      i = close + tag.length;
    } else i++;
  }
  return null;
}
