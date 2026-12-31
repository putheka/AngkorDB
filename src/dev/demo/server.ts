/** The commands the demo answers from its own sample rows instead of the mock's fixed answers. */
import type {
  AppError,
  ConnectionConfig,
  ExplainRun,
  StatementOutcome,
  TableMatch,
  ValueSearchRequest,
  ValueSearchStatus,
} from "@/bindings";
import { mockDescribeTable, mockSchemaDiagram } from "@/dev/mockSchema";
import { mockTableData, tableRows } from "@/dev/mockRows";
import { splitStatements } from "@/dev/mockQuery";
import { appError, type Handler } from "@/dev/mockSupport";
import {
  parseSelect,
  runSelect,
  SelectError,
  type Select,
  type TableLookup,
} from "@/dev/demo/select";

const connection = {
  host: "localhost",
  port: 5432,
  user: "ranger",
  database: "angkor_park",
  sslMode: "prefer",
  color: "none",
  safeMode: "off",
  statementTimeoutMs: null,
  hasPassword: true,
} satisfies Omit<ConnectionConfig, "id" | "name" | "group">;

export const DEMO_CONNECTIONS: ConnectionConfig[] = [
  { ...connection, id: "local", name: "Ticket office", group: "Local", color: "green" },
  {
    ...connection,
    id: "staging",
    name: "Park staging",
    group: "Staging",
    host: "staging.park.internal",
    color: "yellow",
    sslMode: "require",
    safeMode: "confirm",
  },
  {
    ...connection,
    id: "production",
    name: "Park live",
    group: "Production",
    host: "db.park.internal",
    color: "red",
    sslMode: "verify-full",
    safeMode: "read-only",
  },
];

const lookup: TableLookup = (schema, name) => {
  try {
    return mockTableData(schema, name, Number.MAX_SAFE_INTEGER);
  } catch {
    return null;
  }
};

/** A refusal of the demo has no Postgres code; a mistake in the SQL has the one Postgres gives. */
function asAppError(error: unknown, offset: number): AppError {
  if (!(error instanceof SelectError)) throw error;
  if (error.pgCode === null) return appError("VALIDATION", error.message);
  return appError("POSTGRES", error.message, {
    pgCode: error.pgCode,
    position: error.at === null ? null : offset + error.at + 1,
  });
}

const PRETENDED = ["BEGIN", "START", "COMMIT", "END", "ROLLBACK"];

/** Every statement but the ones about a transaction. `body` starts at `at` of the text that ran. */
export function runDemoStatement(
  command: string,
  body: string,
  at: number,
): StatementOutcome | null {
  if (PRETENDED.includes(command)) return null;
  if (!/^(select|with)$/i.test(command)) {
    return {
      kind: "error",
      error: appError(
        "VALIDATION",
        "This demo runs SELECT only. To try a change, edit a cell in a table and press Save.",
      ),
      offset: null,
    };
  }
  try {
    const { columns, rows } = runSelect(parseSelect(body), lookup);
    return { kind: "rows", columns, rows, truncated: false };
  } catch (error) {
    const place = error instanceof SelectError ? error.at : null;
    return {
      kind: "error",
      error: asAppError(error, 0),
      offset: place === null ? null : at + place,
    };
  }
}

/** The plan Postgres would likely pick, with costs and times that only follow the row counts. */
function planOf(select: Select, analyze: boolean): unknown {
  const node = (type: string, rows: number, extra: object, plans: { cost: number }[]) => {
    const cost = plans.reduce((sum, p) => sum + p.cost, 0) + 4 + rows * 0.02;
    const plan = {
      "Node Type": type,
      ...extra,
      "Startup Cost": 0,
      "Total Cost": Number(cost.toFixed(2)),
      "Plan Rows": rows,
      "Plan Width": 48,
      ...(analyze
        ? {
            "Actual Startup Time": Number((cost / 900).toFixed(3)),
            "Actual Total Time": Number((cost / 300).toFixed(3)),
            "Actual Rows": rows,
            "Actual Loops": 1,
          }
        : {}),
      ...(plans.length > 0 ? { Plans: plans.map((p) => ("plan" in p ? p.plan : p)) } : {}),
    };
    return { cost, plan };
  };

  const everything = { ...select, orderBy: [], limit: null, offset: 0 };
  const counted = (part: Partial<Select>) =>
    runSelect({ ...everything, ...part }, lookup).rows.length;
  const star = { items: [{ kind: "star" as const, table: null, at: 0 }], groupBy: [] };

  let top: ReturnType<typeof node> | null = null;
  select.sources.forEach((source, i) => {
    const mine = select.where.filter(
      (c) =>
        (c.ref.table ?? source.alias) === source.alias &&
        lookup(source.schema, source.table)?.columns.some((x) => x.name === c.ref.name),
    );
    const total = lookup(source.schema, source.table)?.rows.length ?? 0;
    const kept = counted({ ...star, sources: [{ ...source, on: null }], where: mine });
    const scan = node(
      "Seq Scan",
      kept,
      {
        "Relation Name": source.table,
        Schema: source.schema,
        Alias: source.alias,
        ...(mine.length > 0 ? { Filter: mine.map((c) => c.ref.name).join(" AND ") } : {}),
        ...(mine.length > 0 && analyze ? { "Rows Removed by Filter": total - kept } : {}),
      },
      [],
    );
    top = top
      ? node(
          "Hash Join",
          counted({ ...star, sources: select.sources.slice(0, i + 1), where: [] }),
          { "Join Type": source.outer ? "Left" : "Inner" },
          [top, node("Hash", kept, {}, [scan])],
        )
      : scan;
  });
  const result = counted({});
  const layers: [boolean, string, number, object][] = [
    [
      select.groupBy.length > 0 || select.items.some((x) => x.kind === "aggregate"),
      "Aggregate",
      result,
      { Strategy: select.groupBy.length > 0 ? "Hashed" : "Plain" },
    ],
    [select.orderBy.length > 0, "Sort", result, {}],
    [select.limit !== null, "Limit", Math.min(result, select.limit ?? result), {}],
  ];
  for (const [there, type, rows, extra] of layers) {
    if (there && top) top = node(type, rows, extra, [top]);
  }
  const root = top as ReturnType<typeof node> | null;
  return [
    {
      Plan: root?.plan,
      ...(analyze
        ? { "Planning Time": 0.21, "Execution Time": Number(((root?.cost ?? 0) / 290).toFixed(3)) }
        : {}),
    },
  ];
}

function searchTable(request: ValueSearchRequest, table: string): TableMatch | null {
  const described = mockDescribeTable(request.schema, table);
  const fold = (text: string) => (request.caseSensitive ? text : text.toLowerCase());
  const wanted = fold(request.value.trim());
  const searched = described.columns.flatMap((c, i) =>
    c.baseType === "jsonb" && !request.includeJson ? [] : [{ name: c.name, i }],
  );
  const hits = tableRows(described).flatMap((row) => {
    const cells = searched.flatMap(({ name, i }) => {
      const value = row[i];
      if (value === null || value === undefined) return [];
      const cell = fold(value);
      return (request.mode === "exact" ? cell === wanted : cell.includes(wanted))
        ? [{ column: name, value }]
        : [];
    });
    return cells.length > 0 ? [{ row, cells }] : [];
  });
  if (hits.length === 0) return null;
  const keys = described.columns.flatMap((c, i) => (c.isPrimaryKey ? [{ name: c.name, i }] : []));
  return {
    schema: request.schema,
    table,
    keyColumns: keys.map((k) => k.name),
    columns: searched.flatMap(({ name }) => {
      const rows = hits.filter((h) => h.cells.some((c) => c.column === name)).length;
      return rows > 0 ? [{ column: name, rows }] : [];
    }),
    rows: hits.length,
    more: false,
    sample: hits.slice(0, 5).map((h) => ({
      key: keys.map((k) => h.row[k.i] ?? null),
      cells: h.cells,
      about: described.columns
        .flatMap(({ name, isPrimaryKey }, i) => {
          const value = h.row[i];
          const known = isPrimaryKey || h.cells.some((c) => c.column === name);
          return value && !known ? [{ column: name, value }] : [];
        })
        .slice(0, 3),
    })),
  };
}

const searches = new Map<string, ValueSearchStatus>();
/** The tabs of each connection, for this visit only. */
const workspaces = new Map<string, string>();

export const demoHandlers: Record<string, Handler> = {
  app_info: () => ({ name: "AngkorDB", version: `${__DEMO_VERSION__} demo`, build: "demo" }),

  save_workspace: (args) => {
    workspaces.set(String(args["connectionId"]), String(args["data"]));
    return null;
  },
  load_workspace: (args) => workspaces.get(String(args["connectionId"])) ?? null,
  startup_state: () => ({ restoreOnLaunch: false, lastConnectionId: null }),

  start_value_search: (args) => {
    const request = args["request"] as ValueSearchRequest;
    if (request.value.trim() === "") throw appError("VALIDATION", "Type a value to look for.");
    const tables = mockSchemaDiagram(request.schema)
      .tables.filter((t) => t.kind === "table")
      .map((t) => t.name)
      .filter((name) => request.tables.length === 0 || request.tables.includes(name));
    const id = crypto.randomUUID();
    searches.set(id, {
      state: "done",
      tablesDone: tables.length,
      tablesTotal: tables.length,
      current: null,
      skipped: [],
      matches: tables.flatMap((t) => searchTable(request, t) ?? []),
      problems: [],
      error: null,
    });
    return id;
  },
  value_search_status: (args): ValueSearchStatus => {
    const found = searches.get(String(args["id"]));
    if (!found) throw appError("NOT_FOUND", "That search is gone.");
    return found;
  },
  cancel_value_search: () => true,

  explain_query: (args): ExplainRun => {
    const sql = String(args["sql"]);
    const analyze = args["analyze"] === true;
    const [span, second] = splitStatements(sql);
    if (!span) throw appError("VALIDATION", "There is no SQL to explain.");
    if (second) throw appError("VALIDATION", "Explain works on one statement at a time.");
    const base = {
      durationMs: 2,
      analyzed: analyze,
      statementKind: "read",
      command: "SELECT",
      rolledBack: analyze,
    } as const;
    try {
      const plan = planOf(parseSelect(sql.slice(span.start, span.end)), analyze);
      return { ...base, outcome: { kind: "plan", json: JSON.stringify(plan) } };
    } catch (error) {
      const place = error instanceof SelectError ? error.at : null;
      return {
        ...base,
        outcome: {
          kind: "error",
          error: asAppError(error, 0),
          offset: place === null ? null : span.start + place,
        },
      };
    }
  },
};
