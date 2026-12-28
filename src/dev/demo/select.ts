/**
 * A small SELECT for the demo on the website, so a query typed there gives its true answer: joins
 * on equal columns, WHERE with AND, GROUP BY, ORDER BY and LIMIT over the sample tables. Anything
 * else is refused by name, never answered wrongly. No alias imports (unit-tested in Node).
 */

export interface DemoColumn {
  name: string;
  typeOid: number;
  typeName: string;
}

export type DemoRow = (string | null)[];

export interface DemoTable {
  columns: DemoColumn[];
  rows: DemoRow[];
}

export type TableLookup = (schema: string, name: string) => DemoTable | null;

/** `at` is where in the text it went wrong, if one place is to blame. */
export class SelectError extends Error {
  readonly pgCode: string | null;
  readonly at: number | null;
  constructor(message: string, pgCode: string | null, at: number | null) {
    super(message);
    this.pgCode = pgCode;
    this.at = at;
  }
}

interface Token {
  kind: "word" | "quoted" | "number" | "string" | "op" | "end";
  /** Words are lowercase, like Postgres reads them. */
  text: string;
  at: number;
}

const TOKEN =
  /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|([A-Za-z_]\w*)|"((?:[^"]|"")+)"|(-?\d+(?:\.\d+)?)|'((?:[^']|'')*)'|(<>|!=|<=|>=|::|[=<>(),.*;+\-/|])/y;

function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < sql.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(sql);
    if (!m) throw new SelectError(`syntax error at or near "${sql.charAt(at)}"`, "42601", at);
    const [whole, word, quoted, number, string, op] = m;
    if (word !== undefined) tokens.push({ kind: "word", text: word.toLowerCase(), at });
    else if (quoted !== undefined)
      tokens.push({ kind: "quoted", text: quoted.replaceAll('""', '"'), at });
    else if (number !== undefined) tokens.push({ kind: "number", text: number, at });
    else if (string !== undefined)
      tokens.push({ kind: "string", text: string.replaceAll("''", "'"), at });
    else if (op !== undefined && op !== ";") tokens.push({ kind: "op", text: op, at });
    at += whole.length;
  }
  tokens.push({ kind: "end", text: "", at: sql.length });
  return tokens;
}

interface ColumnRef {
  table: string | null;
  name: string;
  at: number;
}

const AGGREGATES = ["count", "sum", "avg", "min", "max"] as const;
type Aggregate = (typeof AGGREGATES)[number];

type Item =
  | { kind: "star"; table: string | null; at: number }
  | { kind: "column"; ref: ColumnRef; alias: string | null }
  | {
      kind: "aggregate";
      fn: Aggregate;
      /** `null` is `count(*)`. */
      ref: ColumnRef | null;
      distinct: boolean;
      digits: number | null;
      alias: string | null;
    };

type Condition = { ref: ColumnRef; negated: boolean } & (
  | { op: "=" | "<>" | "<" | ">" | "<=" | ">="; value: string }
  | { op: "null" }
  | { op: "like"; pattern: RegExp }
  | { op: "in"; values: string[] }
  | { op: "between"; low: string; high: string }
);

interface Source {
  schema: string;
  table: string;
  alias: string;
  at: number;
  /** Not on the first one. */
  on: [ColumnRef, ColumnRef] | null;
  outer: boolean;
}

export interface Select {
  items: Item[];
  sources: Source[];
  where: Condition[];
  groupBy: ColumnRef[];
  orderBy: { ref: ColumnRef | number; descending: boolean }[];
  limit: number | null;
  offset: number;
}

const CLAUSES = new Set(
  "from where group order limit offset join inner left on and having union as asc desc nulls".split(
    " ",
  ),
);

export function parseSelect(sql: string): Select {
  const tokens = tokenize(sql);
  let i = 0;
  const peek = (ahead = 0): Token =>
    tokens[Math.min(i + ahead, tokens.length - 1)] ?? { kind: "end", text: "", at: sql.length };
  const next = (): Token => {
    const token = peek();
    i++;
    return token;
  };
  const is = (text: string, ahead = 0) => {
    const token = peek(ahead);
    return (token.kind === "word" || token.kind === "op") && token.text === text;
  };
  const take = (text: string) => {
    if (!is(text)) return false;
    i++;
    return true;
  };
  const unexpected = (token = peek()): SelectError =>
    token.kind === "end"
      ? new SelectError("syntax error at end of input", "42601", token.at)
      : new SelectError(`syntax error at or near "${token.text}"`, "42601", token.at);
  const unsupported = (what: string, at = peek().at) =>
    new SelectError(`This demo doesn't run ${what}. The app sends it to your server.`, null, at);
  const expect = (text: string) => {
    if (!take(text)) throw unexpected();
  };
  const name = (): Token => {
    const token = next();
    if (token.kind === "quoted" || (token.kind === "word" && !CLAUSES.has(token.text)))
      return token;
    throw unexpected(token);
  };
  const literal = (): string => {
    const token = next();
    if (token.kind === "string" || token.kind === "number") return token.text;
    if (token.kind === "word" && ["true", "false"].includes(token.text)) return token.text;
    if (token.kind === "word") throw unsupported("expressions here", token.at);
    throw unexpected(token);
  };
  const wholeNumber = (): number => {
    const token = next();
    if (token.kind !== "number" || !/^\d+$/.test(token.text)) throw unexpected(token);
    return Number(token.text);
  };
  const column = (): ColumnRef => {
    const first = name();
    if (is("(")) throw unsupported(`${first.text}()`, first.at);
    if (!take(".")) return { table: null, name: first.text, at: first.at };
    return { table: first.text, name: name().text, at: first.at };
  };
  const alias = (): string | null => {
    if (take("as")) return name().text;
    const token = peek();
    if (token.kind === "quoted" || (token.kind === "word" && !CLAUSES.has(token.text)))
      return next().text;
    return null;
  };

  const aggregate = (): Omit<Extract<Item, { kind: "aggregate" }>, "alias" | "digits"> | null => {
    const fn = AGGREGATES.find((a) => is(a) && is("(", 1));
    if (!fn) return null;
    i += 2;
    if (fn === "count" && take("*")) {
      expect(")");
      return { kind: "aggregate", fn, ref: null, distinct: false };
    }
    const distinct = take("distinct");
    const ref = column();
    expect(")");
    return { kind: "aggregate", fn, ref, distinct };
  };

  const item = (): Item => {
    const at = peek().at;
    if (take("*")) return { kind: "star", table: null, at };
    if (is(".", 1) && is("*", 2)) {
      const table = name().text;
      i += 2;
      return { kind: "star", table, at };
    }
    if (is("round") && is("(", 1)) {
      i += 2;
      const inner = aggregate();
      if (!inner) throw unsupported("round() on a plain column", at);
      const digits = take(",") ? wholeNumber() : 0;
      expect(")");
      return { ...inner, digits, alias: alias() ?? "round" };
    }
    const found = aggregate();
    if (found) return { ...found, digits: null, alias: alias() };
    const kind = peek().kind;
    if (kind === "number" || kind === "string") throw unsupported("plain values in SELECT");
    const ref = column();
    if (peek().kind === "op" && !is(",") && !is(")")) throw unsupported("expressions in SELECT");
    return { kind: "column", ref, alias: alias() };
  };

  const condition = (): Condition => {
    if (is("(") || is("not") || is("exists")) throw unsupported("this kind of WHERE");
    const ref = column();
    if (take("is")) {
      const negated = take("not");
      expect("null");
      return { ref, op: "null", negated };
    }
    const negated = take("not");
    if (is("like") || is("ilike")) {
      const flags = next().text === "ilike" ? "is" : "s";
      const body = literal()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/%/g, ".*")
        .replace(/_/g, ".");
      return { ref, op: "like", negated, pattern: new RegExp(`^${body}$`, flags) };
    }
    if (take("in")) {
      expect("(");
      if (is("select")) throw unsupported("subqueries");
      const values = [literal()];
      while (take(",")) values.push(literal());
      expect(")");
      return { ref, op: "in", negated, values };
    }
    if (take("between")) {
      const low = literal();
      expect("and");
      return { ref, op: "between", negated, low, high: literal() };
    }
    if (negated) throw unexpected();
    const token = next();
    const op = token.text === "!=" ? "<>" : token.text;
    if (
      token.kind === "op" &&
      (op === "=" || op === "<>" || op === "<" || op === ">" || op === "<=" || op === ">=")
    )
      return { ref, op, negated: false, value: literal() };
    throw unexpected(token);
  };

  const source = (on: boolean, outer: boolean): Source => {
    if (is("(")) throw unsupported("subqueries");
    const first = name();
    const table = take(".") ? name().text : null;
    const found = {
      schema: table === null ? "public" : first.text,
      table: table ?? first.text,
      at: first.at,
      outer,
    };
    const as = alias() ?? found.table;
    if (!on) return { ...found, alias: as, on: null };
    expect("on");
    const wrapped = take("(");
    const left = column();
    expect("=");
    const right = column();
    if (wrapped) expect(")");
    return { ...found, alias: as, on: [left, right] };
  };

  if (is("with")) throw unsupported("WITH queries");
  expect("select");
  if (is("distinct")) throw unsupported("SELECT DISTINCT");
  const items = [item()];
  while (take(",")) items.push(item());
  if (peek().kind === "end") throw unsupported("a SELECT without FROM");
  expect("from");
  const sources = [source(false, false)];
  for (;;) {
    if (is(",")) throw unsupported("a list of tables in FROM");
    const outer = take("left");
    if (outer) take("outer");
    else take("inner");
    if (!take("join")) {
      if (outer) throw unexpected();
      break;
    }
    sources.push(source(true, outer));
  }
  const where: Condition[] = [];
  if (take("where")) {
    do where.push(condition());
    while (take("and"));
    if (is("or")) throw unsupported("OR in WHERE");
  }
  const groupBy: ColumnRef[] = [];
  if (take("group")) {
    expect("by");
    do {
      if (peek().kind === "number") {
        const token = peek();
        const picked = items[wholeNumber() - 1];
        if (picked?.kind !== "column") throw unexpected(token);
        groupBy.push(picked.ref);
      } else groupBy.push(column());
    } while (take(","));
  }
  if (is("having")) throw unsupported("HAVING");
  const orderBy: Select["orderBy"] = [];
  if (take("order")) {
    expect("by");
    do {
      let ref: ColumnRef | number;
      if (peek().kind === "number") ref = wholeNumber();
      else {
        const at = peek().at;
        const found = aggregate();
        if (found) {
          const same = items.findIndex(
            (x) => x.kind === "aggregate" && x.fn === found.fn && x.ref?.name === found.ref?.name,
          );
          if (same < 0) throw unsupported("ORDER BY on something that isn't selected", at);
          ref = same + 1;
        } else ref = column();
      }
      const descending = take("desc");
      if (!descending) take("asc");
      if (is("nulls")) throw unsupported("NULLS FIRST and NULLS LAST");
      orderBy.push({ ref, descending });
    } while (take(","));
  }
  let limit: number | null = null;
  let offset = 0;
  for (;;) {
    if (take("limit")) limit = wholeNumber();
    else if (take("offset")) offset = wholeNumber();
    else break;
  }
  if (is("union") || is("for") || is("fetch")) throw unsupported(peek().text.toUpperCase());
  if (peek().kind !== "end") throw unexpected();
  return { items, sources, where, groupBy, orderBy, limit, offset };
}

const NUMERIC_OIDS = new Set([20, 21, 23, 700, 701, 1700]);

function compareValues(a: string, b: string, numeric: boolean): number {
  if (numeric) return Number(a) - Number(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** NULL is last going up and first going down, like Postgres. */
function compareNullable(a: string | null, b: string | null, numeric: boolean): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return compareValues(a, b, numeric);
}

function matches(value: string | null, c: Condition, numeric: boolean): boolean {
  if (c.op === "null") return (value === null) !== c.negated;
  if (value === null) return false;
  const against = (other: string) => compareValues(value, other, numeric);
  switch (c.op) {
    case "like":
      return c.pattern.test(value) !== c.negated;
    case "in":
      return c.values.some((v) => against(v) === 0) !== c.negated;
    case "between":
      return (against(c.low) >= 0 && against(c.high) <= 0) !== c.negated;
    case "=":
      return against(c.value) === 0;
    case "<>":
      return against(c.value) !== 0;
    case "<":
      return against(c.value) < 0;
    case ">":
      return against(c.value) > 0;
    case "<=":
      return against(c.value) <= 0;
    case ">=":
      return against(c.value) >= 0;
  }
}

function decimals(values: string[]): number {
  return Math.max(0, ...values.map((v) => v.split(".")[1]?.length ?? 0));
}

function runAggregate(
  item: Extract<Item, { kind: "aggregate" }>,
  values: (string | null)[],
  numeric: boolean,
): string | null {
  if (item.ref === null) return String(values.length);
  let present = values.filter((v) => v !== null);
  if (item.distinct) present = [...new Set(present)];
  if (item.fn === "count") return String(present.length);
  if (present.length === 0) return null;
  if (item.fn === "min" || item.fn === "max") {
    const sign = item.fn === "min" ? 1 : -1;
    return present.reduce((a, b) => (compareValues(b, a, numeric) * sign < 0 ? b : a));
  }
  const sum = present.reduce((total, v) => total + Number(v), 0);
  if (item.fn === "sum") return sum.toFixed(item.digits ?? decimals(present));
  return (sum / present.length).toFixed(item.digits ?? 16);
}

/** Run it over the tables `lookup` finds. */
export function runSelect(select: Select, lookup: TableLookup): DemoTable {
  const columns: (DemoColumn & { alias: string })[] = [];
  let rows: DemoRow[] = [[]];

  const resolve = (ref: ColumnRef): number => {
    const found = columns.flatMap((c, i) =>
      c.name === ref.name && (ref.table === null || ref.table === c.alias) ? [i] : [],
    );
    const label = ref.table === null ? `"${ref.name}"` : `${ref.table}.${ref.name}`;
    if (found.length > 1)
      throw new SelectError(`column reference ${label} is ambiguous`, "42702", ref.at);
    const [index] = found;
    if (index === undefined)
      throw new SelectError(`column ${label} does not exist`, "42703", ref.at);
    return index;
  };
  const numericAt = (i: number) => NUMERIC_OIDS.has(columns[i]?.typeOid ?? 0);

  for (const source of select.sources) {
    const table = lookup(source.schema, source.table);
    if (!table)
      throw new SelectError(`relation "${source.table}" does not exist`, "42P01", source.at);
    const before = columns.length;
    columns.push(...table.columns.map((c) => ({ ...c, alias: source.alias })));
    if (!source.on) {
      rows = table.rows;
      continue;
    }
    const [a, b] = [resolve(source.on[0]), resolve(source.on[1])];
    const [mine, theirs] = a >= before ? [a, b] : [b, a];
    if (mine < before || theirs >= before)
      throw new SelectError(
        "This demo joins a table to one named before it, on one equal column.",
        null,
        source.at,
      );
    const byKey = new Map<string, DemoRow[]>();
    for (const row of table.rows) {
      const key = row[mine - before];
      if (key !== null && key !== undefined) byKey.set(key, [...(byKey.get(key) ?? []), row]);
    }
    const nothing: DemoRow[] = source.outer ? [table.columns.map(() => null)] : [];
    rows = rows.flatMap((row) =>
      (byKey.get(row[theirs] ?? "") ?? nothing).map((r) => [...row, ...r]),
    );
  }

  const conditions = select.where.map((c) => ({ c, i: resolve(c.ref) }));
  rows = rows.filter((row) =>
    conditions.every(({ c, i }) => matches(row[i] ?? null, c, numericAt(i))),
  );

  // `*` becomes its columns.
  const items = select.items.flatMap((item): (Item & { index: number | null })[] => {
    if (item.kind === "aggregate")
      return [{ ...item, index: item.ref === null ? null : resolve(item.ref) }];
    if (item.kind === "column") return [{ ...item, index: resolve(item.ref) }];
    const all = columns.flatMap((c, index) =>
      item.table === null || item.table === c.alias
        ? [
            {
              kind: "column" as const,
              ref: { table: c.alias, name: c.name, at: item.at },
              alias: null,
              index,
            },
          ]
        : [],
    );
    if (all.length === 0)
      throw new SelectError(
        `missing FROM-clause entry for table "${item.table ?? ""}"`,
        "42P01",
        item.at,
      );
    return all;
  });

  const output = items.map((item): DemoColumn => {
    const source = item.index === null ? undefined : columns[item.index];
    if (item.kind !== "aggregate")
      return {
        name: (item.kind === "column" ? item.alias : null) ?? source?.name ?? "?column?",
        typeOid: source?.typeOid ?? 25,
        typeName: source?.typeName ?? "text",
      };
    const name = item.alias ?? item.fn;
    if (item.fn === "count") return { name, typeOid: 20, typeName: "bigint" };
    if (item.fn === "sum" || item.fn === "avg") {
      if (!NUMERIC_OIDS.has(source?.typeOid ?? 0))
        throw new SelectError(
          `function ${item.fn}(${source?.typeName ?? "unknown"}) does not exist`,
          "42883",
          item.ref?.at ?? null,
        );
      return { name, typeOid: 1700, typeName: "numeric" };
    }
    return { name, typeOid: source?.typeOid ?? 25, typeName: source?.typeName ?? "text" };
  });

  const grouped = select.groupBy.length > 0 || items.some((x) => x.kind === "aggregate");
  /** The output row beside a row it came from, so ORDER BY can use columns that aren't selected. */
  let made: { out: DemoRow; from: DemoRow }[];
  const keys = select.groupBy.map((ref) => {
    // A name can also be the alias of a selected column.
    const selected = items.find(
      (x) => x.kind === "column" && ref.table === null && x.alias === ref.name,
    );
    return selected?.index ?? resolve(ref);
  });
  if (grouped) {
    for (const item of items) {
      if (item.kind === "column" && item.index !== null && !keys.includes(item.index))
        throw new SelectError(
          `column "${item.ref.name}" must appear in the GROUP BY clause or be used in an aggregate function`,
          "42803",
          item.ref.at,
        );
    }
    const groups = new Map<string, DemoRow[]>();
    for (const row of rows) {
      const key = JSON.stringify(keys.map((k) => row[k]));
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    // Without GROUP BY there is one row, even over nothing.
    if (keys.length === 0 && groups.size === 0) groups.set("", []);
    made = [...groups.values()].map((group) => ({
      from: group[0] ?? [],
      out: items.map((item) => {
        const { index } = item;
        if (item.kind !== "aggregate") return group[0]?.[index ?? 0] ?? null;
        return runAggregate(
          item,
          group.map((row) => (index === null ? "" : (row[index] ?? null))),
          index !== null && numericAt(index),
        );
      }),
    }));
  } else {
    made = rows.map((row) => ({ from: row, out: items.map((x) => row[x.index ?? 0] ?? null) }));
  }

  const order = select.orderBy.map(({ ref, descending }) => {
    const sign = descending ? -1 : 1;
    let at = typeof ref === "number" ? ref - 1 : -1;
    if (typeof ref !== "number" && ref.table === null)
      at = output.findIndex((c) => c.name === ref.name);
    const column = output[at];
    if (column) return { out: true, at, numeric: NUMERIC_OIDS.has(column.typeOid), sign };
    if (typeof ref === "number")
      throw new SelectError(`ORDER BY position ${ref} is not in select list`, "42P10", null);
    const index = resolve(ref);
    if (grouped && !keys.includes(index))
      throw new SelectError(
        `column "${ref.name}" must appear in the GROUP BY clause or be used in an aggregate function`,
        "42803",
        ref.at,
      );
    return { out: false, at: index, numeric: numericAt(index), sign };
  });
  if (order.length > 0) {
    made.sort((a, b) => {
      for (const { out, at, numeric, sign } of order) {
        const [x, y] = out ? [a.out[at], b.out[at]] : [a.from[at], b.from[at]];
        const result = compareNullable(x ?? null, y ?? null, numeric) * sign;
        if (result !== 0) return result;
      }
      return 0;
    });
  }

  const end = select.limit === null ? undefined : select.offset + select.limit;
  return { columns: output, rows: made.slice(select.offset, end).map((m) => m.out) };
}
