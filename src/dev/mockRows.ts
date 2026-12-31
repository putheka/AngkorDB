/**
 * Fake row browsing for the in-browser mock backend. Rows are generated from the table's
 * columns (at most `MAX_ROWS` per table) and paged, sorted and filtered here the way the Rust
 * side does it in SQL. Values are text, like the real thing.
 */
import type { ColumnStatistics, ExactSummary } from "@/bindings";
import { mockExact, mockStatistics, mockSummary } from "@/dev/mockColumnSummary";
import type {
  ColumnInfo,
  Filter,
  LimitedCount,
  RowCount,
  RowPage,
  RowQuery,
  SortSpec,
  TableDescription,
} from "@/bindings";
import { mockDescribeTable, mockRowEstimate } from "@/dev/mockSchema";
import { appError, type Handler } from "@/dev/mockSupport";

const MAX_ROWS = 1000;
const MAX_LIMIT = 10_000;

export type Row = (string | null)[];

const NUMERIC = ["smallint", "integer", "bigint", "numeric", "double precision", "real"];
const isNumeric = (column: ColumnInfo) => NUMERIC.includes(column.baseType);

function cell(column: ColumnInfo, i: number): string | null {
  // A bigint above 2^53: a JS number would round this, the text must not.
  if (column.name === "big_counter") return i === 1 ? "9007199254740993" : String(i * 1_000_003);
  if (!column.isPrimaryKey && column.nullable && i % 7 === 0) return null;
  switch (column.baseType) {
    case "bigint":
    case "integer":
    case "smallint":
      return String(i);
    case "numeric":
    case "double precision":
    case "real":
      return (i * 12.5).toFixed(2);
    case "boolean":
      return i % 2 === 0 ? "true" : "false";
    case "timestamp with time zone":
      return new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString();
    case "jsonb":
    case "json":
      return `{"n": ${i}}`;
    case "text[]":
      return `{tag-${i % 3},tag-${i % 5}}`;
    case "user_status":
      return ["active", "invited", "suspended"][i % 3] ?? "active";
    default:
      if (column.name === "email") return `user${i}@example.com`;
      if (column.name === "status") return ORDER_STATUS[i % ORDER_STATUS.length] ?? null;
      if (column.name === "name" && SCRIPTS[i - 8]) return SCRIPTS[i - 8] ?? null;
      return `${column.name}-${i}`;
  }
}

/** Scripts that a tight row cuts off, or that start on the right (ANG-241). */
const SCRIPTS = [
  "ភាសាខ្មែរ ស្ត្រី ក្រុមហ៊ុន ញ៉ាំ",
  "ภาษาไทย ที่ปู่ ญี่ปุ่น น้ำ",
  "اللغة العربية مُحَمَّد",
  "中文数据库 日本語 한국어",
  "👩‍👩‍👧 🇰🇭 🙏🏽 ❤️",
];

const ORDER_STATUS = ["paid", "paid", "pending", "shipped", "paid", "cancelled"];

const cache = new Map<string, Row[]>();

/** Replace a table's rows (what the mock `apply_changes` commits). */
export function setTableRows(desc: TableDescription, rows: Row[]) {
  cache.set(`${desc.schema}.${desc.name}`, rows);
}

export function tableRows(desc: TableDescription): Row[] {
  const key = `${desc.schema}.${desc.name}`;
  let rows = cache.get(key);
  if (!rows) {
    const total = Math.min(mockRowEstimate(desc.schema, desc.name) ?? 50, MAX_ROWS);
    rows = Array.from({ length: total }, (_, n) => desc.columns.map((c) => cell(c, n + 1)));
    cache.set(key, rows);
  }
  return rows;
}

export function column(desc: TableDescription, name: string): [index: number, column: ColumnInfo] {
  const index = desc.columns.findIndex((c) => c.name === name);
  const found = desc.columns[index];
  if (!found) throw appError("VALIDATION", `${desc.name} has no column "${name}"`);
  return [index, found];
}

function compare(c: ColumnInfo, a: string, b: string): number {
  return isNumeric(c) ? Number(a) - Number(b) : a.localeCompare(b);
}

function likeRegex(pattern: string, flags: string): RegExp {
  // `\\%` and `\\_` are the characters themselves.
  const body = pattern.replace(/\\(.)|%|_|[.*+?^${}()|[\]]/g, (part, escaped?: string) =>
    escaped !== undefined
      ? escaped.replace(/[.*+?^${}()|[\]\\]/, "\\$&")
      : part === "%"
        ? ".*"
        : part === "_"
          ? "."
          : `\\${part}`,
  );
  return new RegExp(`^${body}$`, flags);
}

function matches(desc: TableDescription, row: Row, filter: Filter): boolean {
  const [index, c] = column(desc, filter.column);
  const value = row[index] ?? null;
  const [first = "", second = ""] = filter.values;
  switch (filter.op) {
    case "isNull":
      return value === null;
    case "isNotNull":
      return value !== null;
    case "like":
      return value !== null && likeRegex(first, "").test(value);
    case "iLike":
      return value !== null && likeRegex(first, "i").test(value);
    case "in":
      return value !== null && filter.values.some((v) => compare(c, value, v) === 0);
    case "between":
      return value !== null && compare(c, value, first) >= 0 && compare(c, value, second) <= 0;
    default: {
      if (value === null) return false; // NULL compared to anything is not true
      const order = compare(c, value, first);
      return {
        eq: order === 0,
        ne: order !== 0,
        lt: order < 0,
        gt: order > 0,
        le: order <= 0,
        ge: order >= 0,
      }[filter.op];
    }
  }
}

const RAW_COMPARISON = /^(\w+)\s*(=|<>|!=|<=|>=|<|>)\s*(?:'([^']*)'|(-?\d+(?:\.\d+)?))$/;
const RAW_OPS = {
  "=": "eq",
  "<>": "ne",
  "!=": "ne",
  "<=": "le",
  ">=": "ge",
  "<": "lt",
  ">": "gt",
} as const;

/**
 * Stands in for the server evaluating a raw WHERE: only `column <op> value` and `column IS [NOT]
 * NULL` are understood; anything else fails like a syntax error would.
 */
function rawFilter(raw: string): Filter {
  const text = raw
    .trim()
    .replace(/^where\s+/i, "")
    .replace(/;$/, "")
    .trim();
  const nulls = /^(\w+)\s+IS\s+(NOT\s+)?NULL$/i.exec(text);
  if (nulls?.[1]) return { column: nulls[1], op: nulls[2] ? "isNotNull" : "isNull", values: [] };
  const cmp = RAW_COMPARISON.exec(text);
  if (cmp?.[1] && cmp[2]) {
    const op = RAW_OPS[cmp[2] as keyof typeof RAW_OPS];
    return { column: cmp[1], op, values: [cmp[3] ?? cmp[4] ?? ""] };
  }
  throw appError("POSTGRES", `syntax error at or near "${text.split(/\s+/)[0] ?? ""}"`, {
    pgCode: "42601",
    hint: "The browser mock only understands `column = value` style conditions.",
  });
}

function filtered(desc: TableDescription, filters: Filter[], rawWhere: string | null): Row[] {
  const all = rawWhere && rawWhere.trim() ? [...filters, rawFilter(rawWhere)] : filters;
  return tableRows(desc).filter((row) => all.every((f) => matches(desc, row, f)));
}

function sorted(desc: TableDescription, rows: Row[], sort: SortSpec[]): Row[] {
  const keys = sort.map((s) => ({ ...s, at: column(desc, s.column) }));
  if (keys.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const {
      at: [index, c],
      dir,
    } of keys) {
      const x = a[index] ?? null;
      const y = b[index] ?? null;
      if (x === y) continue;
      // Postgres puts NULL last when ascending, first when descending.
      const order = x === null ? 1 : y === null ? -1 : compare(c, x, y);
      return dir === "asc" ? order : -order;
    }
    return 0;
  });
}

/** The columns and first `limit` rows of a table, for the mock SQL tab's `SELECT * FROM table`. */
export function mockTableData(schema: string, table: string, limit: number) {
  const desc = mockDescribeTable(schema, table);
  return {
    columns: desc.columns.map((c) => ({ name: c.name, typeOid: c.typeOid, typeName: c.typeName })),
    rows: tableRows(desc).slice(0, limit),
  };
}

type Rows = Row[] | { length: number; slice: (from: number, to: number) => Row[] };

/** Its rows are made when they are read. The estimate is a little off, as they are. */
const BIG_ROWS = 998_760;
const isBig = (desc: TableDescription) => desc.schema === "public" && desc.name === "metrics_big";
const bigTable = (desc: TableDescription): Rows => ({
  length: BIG_ROWS,
  slice: (from: number, to: number) =>
    Array.from({ length: Math.max(0, Math.min(to, BIG_ROWS) - from) }, (_, n) =>
      desc.columns.map((c) => cell(c, from + n + 1)),
    ),
});

/** As the server says it: the columns that place a row, when none of them can be NULL. */
function mockOrderKey(desc: TableDescription, sort: SortSpec[]): number[] | null {
  if (desc.identity.kind !== "primaryKey" && desc.identity.kind !== "uniqueIndex") return null;
  const names = [...new Set([...sort.map((s) => s.column), ...desc.identity.columns])];
  const at = names.map((name) => desc.columns.findIndex((c) => c.name === name));
  return at.some((i) => desc.columns[i]?.nullable !== false) ? null : at;
}

/** Where the row with these values is; -1 without values. */
function placeOf(rows: Rows, key: number[], values: string[]): number {
  if (values.length === 0) return -1;
  if (!Array.isArray(rows)) return Number(values[0]) - 1;
  return rows.findIndex((row) => key.every((i, n) => row[i] === values[n]));
}

export function createRowHandlers(requireOpen: (id: string) => void): Record<string, Handler> {
  return {
    fetch_rows: (args): RowPage => {
      requireOpen(String(args["connectionId"]));
      const query = args["query"] as RowQuery;
      const desc = mockDescribeTable(query.schema, query.table);
      const limit = Math.min(Math.max(query.limit, 1), MAX_LIMIT);
      const all =
        isBig(desc) && query.filters.length === 0 && !query.rawWhere && query.sort.length === 0
          ? bigTable(desc)
          : sorted(desc, filtered(desc, query.filters, query.rawWhere), query.sort);
      const key = mockOrderKey(desc, query.sort);
      const at = query.anchor && key ? placeOf(all, key, query.anchor.values) : -1;
      const side = query.anchor?.side;
      const end = side === "before" ? (at === -1 ? all.length : at) - query.offset : 0;
      const start =
        side === "before"
          ? Math.max(0, end - limit)
          : at + (side === "after" ? 1 : side === "from" ? 0 : 1) + query.offset;
      const rows = all.slice(start, side === "before" ? Math.max(0, end) : start + limit);
      return {
        columns: desc.columns.map((c) => ({
          name: c.name,
          typeOid: c.typeOid,
          typeName: c.typeName,
        })),
        rows,
        identity: desc.identity,
        ctids: desc.identity.kind === "ctid" ? rows.map((_, i) => `(0,${start + i + 1})`) : [],
        hasMore: side === "before" ? start > 0 : all.length > start + limit,
        orderKey: key,
      };
    },

    count_matching: (args): LimitedCount => {
      requireOpen(String(args["connectionId"]));
      const desc = mockDescribeTable(String(args["schema"]), String(args["table"]));
      const found = filtered(desc, args["filters"] as Filter[], null).length;
      const cap = Math.min(Math.max(Number(args["cap"]), 1), MAX_LIMIT);
      return { count: Math.min(found, cap), capped: found > cap, timedOut: false };
    },

    column_statistics: (args): ColumnStatistics => {
      requireOpen(String(args["connectionId"]));
      const table = String(args["table"]);
      const desc = mockDescribeTable(String(args["schema"]), table);
      const [index, info] = column(desc, String(args["column"]));
      return mockStatistics(
        table,
        info,
        tableRows(desc).map((row) => row[index] ?? null),
      );
    },

    summarize_column: (args): Promise<ExactSummary> => {
      requireOpen(String(args["connectionId"]));
      const table = String(args["table"]);
      const desc = mockDescribeTable(String(args["schema"]), table);
      const [index, info] = column(desc, String(args["column"]));
      const rows = filtered(desc, args["filters"] as Filter[], args["rawWhere"] as string | null);
      return mockExact(String(args["tabId"]), table, () =>
        mockSummary(
          info,
          rows.map((row) => row[index] ?? null),
        ),
      );
    },

    linked_names: (args): [string, string | null][] => {
      requireOpen(String(args["connectionId"]));
      const desc = mockDescribeTable(String(args["schema"]), String(args["table"]));
      const at = (name: unknown) => desc.columns.findIndex((c) => c.name === name);
      const [key, name] = [at(args["key"]), at(args["name"])];
      const wanted = new Set(args["values"] as string[]);
      return tableRows(desc).flatMap((row): [string, string | null][] => {
        const value = row[key];
        return value && wanted.has(value) ? [[value, row[name] ?? null]] : [];
      });
    },

    count_rows: (args): RowCount => {
      requireOpen(String(args["connectionId"]));
      const desc = mockDescribeTable(String(args["schema"]), String(args["table"]));
      const filters = args["filters"] as Filter[];
      const rawWhere = (args["rawWhere"] as string | null) ?? null;
      const estimate = mockRowEstimate(desc.schema, desc.name);
      if (
        filters.length === 0 &&
        !rawWhere &&
        args["exact"] !== true &&
        estimate !== null &&
        desc.kind === "table"
      ) {
        return { count: estimate, exact: false };
      }
      if (isBig(desc) && filters.length === 0 && !rawWhere) return { count: BIG_ROWS, exact: true };
      return { count: filtered(desc, filters, rawWhere).length, exact: true };
    },
  };
}
