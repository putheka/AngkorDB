/**
 * What to offer for a place in a SQL statement (ANG-30): tables, columns of the tables the
 * statement uses, functions. Pure functions over an index of the schema.
 */
import type { CompletionSchema } from "../../../bindings.ts";
import { literal } from "../../../lib/literal.ts";
import type { CompletionContext, TableRef } from "./analyze.ts";
import { BUILTIN_FUNCTIONS } from "./functions.ts";

export type SuggestionType =
  "table" | "view" | "column" | "function" | "schema" | "alias" | "join" | "value";

export interface Suggestion {
  /** What the list shows. */
  label: string;
  /** What is written: the label, quoted if the name needs it. */
  insert: string;
  type: SuggestionType;
  /** Next to the label: a column's type, what a function returns. */
  detail?: string;
  /** At the right edge: the table a column is from. */
  owner?: string;
  /** Beside the list while this one is chosen: a comment, a function's arguments. */
  note?: string;
  /** Higher comes first when the typed text matches equally well. */
  boost?: number;
  /** A function: the cursor goes between the parentheses (or after them when it takes nothing). */
  call?: "args" | "none";
}

type Table = CompletionSchema["tables"][number];
type ForeignKey = CompletionSchema["foreignKeys"][number];

const tableId = (schema: string, name: string) => JSON.stringify([schema, name]);

/** The schema ready for lookups. Built once per schema, used for every keystroke. */
export interface SchemaIndex {
  schema: CompletionSchema;
  /** Table name (lower case) → every table with it, in search path order first. */
  byName: Map<string, Table[]>;
  schemas: string[];
  inPath: Set<string>;
  /** `schema.table` → the foreign keys on it, and the ones that point at it. */
  keys: Map<string, ForeignKey[]>;
  /** Enum type, as its columns name it → its values. */
  enums: Map<string, readonly string[]>;
}

/** Names that are plain lower-case words need no quotes; anything else does. */
export function quoteIfNeeded(name: string): string {
  return /^[a-z_][a-z0-9_$]*$/.test(name) && !RESERVED.has(name)
    ? name
    : `"${name.replace(/"/g, '""')}"`;
}

const RESERVED = new Set([
  "all",
  "analyse",
  "analyze",
  "and",
  "any",
  "array",
  "as",
  "asc",
  "both",
  "case",
  "cast",
  "check",
  "collate",
  "column",
  "constraint",
  "create",
  "current_date",
  "current_time",
  "current_timestamp",
  "current_user",
  "default",
  "desc",
  "distinct",
  "do",
  "else",
  "end",
  "except",
  "false",
  "fetch",
  "for",
  "foreign",
  "from",
  "grant",
  "group",
  "having",
  "in",
  "initially",
  "intersect",
  "into",
  "leading",
  "limit",
  "localtime",
  "localtimestamp",
  "not",
  "null",
  "offset",
  "on",
  "only",
  "or",
  "order",
  "placing",
  "primary",
  "references",
  "returning",
  "select",
  "session_user",
  "some",
  "symmetric",
  "table",
  "then",
  "to",
  "trailing",
  "true",
  "union",
  "unique",
  "user",
  "using",
  "variadic",
  "when",
  "where",
  "window",
  "with",
]);

export function buildIndex(schema: CompletionSchema): SchemaIndex {
  const rank = (s: string) => {
    const at = schema.searchPath.indexOf(s);
    return at === -1 ? schema.searchPath.length : at;
  };
  const byName = new Map<string, Table[]>();
  for (const table of schema.tables) {
    const key = table.name.toLowerCase();
    const list = byName.get(key);
    if (list) list.push(table);
    else byName.set(key, [table]);
  }
  const keys = new Map<string, ForeignKey[]>();
  for (const key of schema.foreignKeys) {
    const ends = new Set([
      tableId(key.schema, key.table),
      tableId(key.targetSchema, key.targetTable),
    ]);
    for (const end of ends) keys.set(end, [...(keys.get(end) ?? []), key]);
  }
  for (const list of byName.values()) list.sort((a, b) => rank(a.schema) - rank(b.schema));
  return {
    schema,
    byName,
    schemas: [...new Set(schema.tables.map((t) => t.schema))],
    inPath: new Set(schema.searchPath),
    keys,
    enums: new Map(schema.enums.map((e) => [e.typeName, e.values])),
  };
}

/** The table a reference points at: in its schema if it has one, else the first on the search path. */
export function resolve(
  index: SchemaIndex,
  ref: Pick<TableRef, "schema" | "name">,
): Table | undefined {
  const list = index.byName.get(ref.name.toLowerCase());
  if (!list) return undefined;
  if (ref.schema !== null)
    return list.find((t) => t.schema.toLowerCase() === ref.schema?.toLowerCase());
  return list.find((t) => index.inPath.has(t.schema));
}

/** The columns of a table, in its own order. `qualifier` is written in front of the ones in `shared`. */
const columnsOf = (
  table: Table,
  qualifier = "",
  shared: ReadonlySet<string> = new Set(),
): Suggestion[] =>
  table.columns.map((c, i) => ({
    label: c.name,
    insert: `${shared.has(c.name) ? `${qualifier}.` : ""}${quoteIfNeeded(c.name)}`,
    type: "column",
    detail: c.typeName,
    owner: table.name,
    ...(c.comment === null ? {} : { note: c.comment }),
    boost: 20 - i / 1000,
  }));

/** The column names that more than one of these tables has: alone they are ambiguous. */
function sharedColumns(tables: readonly Table[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { columns } of tables) {
    for (const { name } of columns) (seen.has(name) ? shared : seen).add(name);
  }
  return shared;
}

const functionSuggestion = (name: string, signature: string, boost: number): Suggestion => {
  const [args = signature, result] = signature.split(" → ");
  return {
    label: name,
    insert: quoteIfNeeded(name),
    type: "function",
    detail: result ?? "procedure",
    note: `${name}${args}`,
    boost,
    call: args === "()" ? "none" : "args",
  };
};

const nameOf = (ref: TableRef) => quoteIfNeeded(ref.alias ?? ref.name);

/** `o.user_id = u.id` for one key, from the names the two tables go by. */
function condition(key: ForeignKey, owner: string, target: string): string {
  return key.columns
    .map(
      (column, i) =>
        `${owner}.${quoteIfNeeded(column)} = ${target}.${quoteIfNeeded(key.targetColumns[i] ?? "")}`,
    )
    .join(" AND ");
}

/** `order_items` → `oi`; with a number when that is taken or a word of SQL. */
export function shortName(table: string, taken: ReadonlySet<string>): string {
  const letters = table
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((word) => /^[a-z]/.exec(word)?.[0] ?? "")
    .join("");
  const base = letters === "" ? "t" : letters;
  let name = base;
  for (let i = 2; taken.has(name) || RESERVED.has(name); i++) name = `${base}${i}`;
  return name;
}

/** After JOIN: whole lines for the tables that a foreign key links to the ones before. */
function joins(index: SchemaIndex, to: readonly TableRef[]): Suggestion[] {
  const taken = new Set(to.map((ref) => (ref.alias ?? ref.name).toLowerCase()));
  // Short names when the statement uses them, whole ones when it does not.
  const short = to.some((ref) => ref.alias !== null);
  const out: Suggestion[] = [];
  for (const ref of to) {
    const here = resolve(index, ref);
    if (!here) continue;
    const id = tableId(here.schema, here.name);
    for (const key of index.keys.get(id) ?? []) {
      const owns = tableId(key.schema, key.table) === id;
      const pointsHere = tableId(key.targetSchema, key.targetTable) === id;
      // A key to the table itself goes both ways: a parent's row, and its children.
      for (const outward of [...(owns ? [true] : []), ...(pointsHere ? [false] : [])]) {
        const schema = outward ? key.targetSchema : key.schema;
        const name = outward ? key.targetTable : key.table;
        const written = index.inPath.has(schema)
          ? quoteIfNeeded(name)
          : `${quoteIfNeeded(schema)}.${quoteIfNeeded(name)}`;
        const alias = short || taken.has(name.toLowerCase()) ? shortName(name, taken) : null;
        const joined = alias ?? quoteIfNeeded(name);
        const on = outward
          ? condition(key, nameOf(ref), joined)
          : condition(key, joined, nameOf(ref));
        const line = `${written}${alias === null ? "" : ` ${alias}`} ON ${on}`;
        out.push({ label: line, insert: line, type: "join", boost: 40 });
      }
    }
  }
  return dedupe(out);
}

/** After `JOIN table ON`: the conditions its foreign keys make. */
function conditions(index: SchemaIndex, table: TableRef, to: readonly TableRef[]): Suggestion[] {
  const joined = resolve(index, table);
  if (!joined) return [];
  const id = tableId(joined.schema, joined.name);
  const out: Suggestion[] = [];
  for (const ref of to) {
    const other = resolve(index, ref);
    if (!other) continue;
    const otherId = tableId(other.schema, other.name);
    for (const key of index.keys.get(id) ?? []) {
      const owner = tableId(key.schema, key.table);
      const target = tableId(key.targetSchema, key.targetTable);
      const lines = [
        ...(owner === id && target === otherId ? [condition(key, nameOf(table), nameOf(ref))] : []),
        ...(owner === otherId && target === id ? [condition(key, nameOf(ref), nameOf(table))] : []),
      ];
      for (const line of lines) out.push({ label: line, insert: line, type: "join", boost: 40 });
    }
  }
  return dedupe(out);
}

/** The values a column can hold, when its type is an enum. */
function valuesOf(
  index: SchemaIndex,
  path: readonly string[],
  scope: readonly TableRef[],
): Suggestion[] {
  const column = path.at(-1)?.toLowerCase();
  const qualifier = path.at(-2)?.toLowerCase();
  for (const ref of scope) {
    if (
      qualifier !== undefined &&
      ref.alias?.toLowerCase() !== qualifier &&
      ref.name.toLowerCase() !== qualifier
    ) {
      continue;
    }
    const found = resolve(index, ref)?.columns.find((c) => c.name.toLowerCase() === column);
    const values = found && index.enums.get(found.typeName);
    if (!values) continue;
    return values.map((value, i) => ({
      label: value,
      insert: literal(value),
      type: "value",
      detail: found.typeName,
      // In the order of the type.
      boost: 60 - Math.min(i, 15),
    }));
  }
  return [];
}

/** The offers for `context`, unfiltered: the editor narrows them as the word is typed. */
export function suggest(index: SchemaIndex, context: CompletionContext): Suggestion[] {
  switch (context.kind) {
    case "none":
      return [];

    case "member": {
      const [first, second] = context.qualifier;
      const out: Suggestion[] = [];
      if (context.qualifier.length === 1 && first !== undefined) {
        // `u.` where u is an alias or a table used in the statement.
        const used = context.scope.filter(
          (r) =>
            (r.alias ?? r.name).toLowerCase() === first.toLowerCase() ||
            r.name.toLowerCase() === first.toLowerCase(),
        );
        for (const ref of used) {
          const table = resolve(index, ref);
          if (table) out.push(...columnsOf(table));
        }
        if (out.length > 0) return dedupe(out);
        // `public.` : the tables of a schema.
        for (const table of index.schema.tables) {
          if (table.schema.toLowerCase() === first.toLowerCase())
            out.push(tableSuggestion(table, false));
        }
        if (out.length > 0) return out;
        // `users.` outside any FROM: the columns of that table.
        const table = resolve(index, { schema: null, name: first });
        return table ? columnsOf(table) : [];
      }
      if (context.qualifier.length === 2 && first !== undefined && second !== undefined) {
        const table = resolve(index, { schema: first, name: second });
        return table ? columnsOf(table) : [];
      }
      return [];
    }

    case "table": {
      const out: Suggestion[] = joins(index, context.joinTo);
      for (const table of index.schema.tables) {
        out.push(tableSuggestion(table, !index.inPath.has(table.schema)));
      }
      for (const schema of index.schemas) {
        out.push({
          label: schema,
          insert: quoteIfNeeded(schema),
          type: "schema",
          detail: "schema",
          boost: -2,
        });
      }
      return out;
    }

    case "value":
      return valuesOf(index, context.comparedTo, context.scope);

    case "expression": {
      // A name that is being made up is not in any list.
      if (context.naming) return [];
      const out: Suggestion[] = [];
      if (context.comparedTo) out.push(...valuesOf(index, context.comparedTo, context.scope));
      if (context.joining) {
        out.push(...conditions(index, context.joining.table, context.joining.to));
      }
      const used = context.scope.flatMap((ref) => {
        const table = resolve(index, ref);
        return table ? [{ ref, table }] : [];
      });
      const shared = sharedColumns(used.map((u) => u.table));
      for (const { ref, table } of used) {
        out.push(...columnsOf(table, nameOf(ref), shared));
        // The name to qualify with (`u.`), for when two tables have the same column.
        const qualifier = ref.alias ?? table.name;
        out.push({
          label: qualifier,
          insert: quoteIfNeeded(qualifier),
          type: "alias",
          detail: ref.alias ? `alias of ${table.name}` : (KINDS[table.kind] ?? "table"),
          boost: 12,
        });
      }
      for (const [name, signature] of BUILTIN_FUNCTIONS)
        out.push(functionSuggestion(name, signature, 0));
      for (const fn of index.schema.functions) {
        const shown = index.inPath.has(fn.schema) ? fn.name : `${fn.schema}.${fn.name}`;
        out.push({ ...functionSuggestion(fn.name, fn.signature, 5), label: shown });
      }
      return out;
    }
  }
}

const KINDS: Partial<Record<Table["kind"], string>> = {
  view: "view",
  materializedView: "materialized view",
  foreignTable: "foreign table",
  partitionedTable: "partitioned table",
};

function tableSuggestion(table: Table, qualified: boolean): Suggestion {
  const name = qualified
    ? `${quoteIfNeeded(table.schema)}.${quoteIfNeeded(table.name)}`
    : quoteIfNeeded(table.name);
  return {
    label: qualified ? `${table.schema}.${table.name}` : table.name,
    insert: name,
    type: table.kind === "view" || table.kind === "materializedView" ? "view" : "table",
    detail: KINDS[table.kind] ?? "table",
    ...(qualified ? {} : { owner: table.schema }),
    boost: 10,
  };
}

/** Drop later duplicates of the same column (the same table used twice). */
function dedupe(list: Suggestion[]): Suggestion[] {
  const seen = new Set<string>();
  return list.filter((s) => (seen.has(s.label) ? false : (seen.add(s.label), true)));
}
