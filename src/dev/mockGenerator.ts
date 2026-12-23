/**
 * A pretend `generator_plan` for the in-browser mock: columns from the mock schema, with what the
 * seed adds on top (an enum, a unique email, two checks) and parent ids for foreign keys; and a
 * pretend write of generated rows that counts up over time and can be stopped (ANG-108).
 */
import type {
  CheckRule,
  GenerateRequest,
  GenerateStatus,
  GeneratorPlan,
  PlanCheck,
  PlanColumn,
  PlanForeignKey,
  UniqueSet,
} from "@/bindings";
import { mockDescribeTable } from "@/dev/mockSchema";
import { appError } from "@/dev/mockSupport";

/** Rows of the tables a foreign key can point at, as the seed has them. */
const PARENT_ROWS: Record<string, number> = { "public.orders": 1_000, "public.users": 205 };
const MAX_PARENT_KEYS = 10_000;

const ENUMS: Record<string, string[]> = { user_status: ["active", "invited", "suspended"] };

const CHECKS: Record<string, { name: string; definition: string; rule: CheckRule }[]> = {
  "public.order_items": [
    {
      name: "order_items_qty_check",
      definition: "CHECK ((qty > 0))",
      rule: { kind: "min", column: "qty", value: "0", text: false, inclusive: false },
    },
  ],
  "public.orders": [
    {
      name: "orders_status_check",
      definition:
        "CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'shipped'::text, 'cancelled'::text])))",
      rule: {
        kind: "oneOf",
        column: "status",
        values: ["pending", "paid", "shipped", "cancelled"],
        text: true,
      },
    },
  ],
};

const UNIQUE: Record<string, string[][]> = { "public.users": [["email"]] };

/** `numeric(12,2)` → 12 and 2; `character varying(100)` → 100. */
function modifiers(
  typeName: string,
): Pick<PlanColumn, "maxLength" | "numericPrecision" | "numericScale"> {
  const match = /^(.*)\((\d+)(?:,\s*(\d+))?\)$/.exec(typeName);
  const none = { maxLength: null, numericPrecision: null, numericScale: null };
  if (!match) return none;
  const [, base, first, second] = match;
  if (base === "numeric") {
    return { maxLength: null, numericPrecision: Number(first), numericScale: Number(second ?? 0) };
  }
  return { ...none, maxLength: Number(first) };
}

/** Postgres prints `smallint`, but the catalog's `typname` (what the real plan sends) is `int2`. */
const TYPNAME: Record<string, string> = {
  smallint: "int2",
  integer: "int4",
  bigint: "int8",
  real: "float4",
  "double precision": "float8",
  boolean: "bool",
  "character varying": "varchar",
  character: "bpchar",
  "timestamp without time zone": "timestamp",
  "timestamp with time zone": "timestamptz",
  "time without time zone": "time",
  "time with time zone": "timetz",
};

const pgTypeName = (printed: string) => TYPNAME[printed] ?? printed;

export function mockGeneratorPlan(schema: string, table: string): GeneratorPlan {
  const described = mockDescribeTable(schema, table);
  if (described.kind !== "table" && described.kind !== "partitionedTable") {
    throw appError(
      "VALIDATION",
      `${schema}.${table} is not a table: rows can only be generated for a table`,
    );
  }
  const key = `${schema}.${table}`;

  const columns = described.columns.map((c): PlanColumn => {
    const isArray = c.typeName.endsWith("[]");
    const base = (isArray ? c.typeName.slice(0, -2) : c.baseType).replace(/\(.*\)$/, "");
    return {
      position: c.position,
      name: c.name,
      typeName: c.typeName,
      baseType: pgTypeName(base),
      isArray,
      nullable: c.nullable,
      defaultValue: c.defaultValue,
      identity: c.identity,
      generated: c.generated,
      ...modifiers(c.typeName),
      enumLabels: ENUMS[base] ?? null,
    };
  });

  const primary = described.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
  const uniqueSets: UniqueSet[] = [
    ...(primary.length > 0
      ? [{ name: `${table}_pkey`, columns: primary, primary: true, partial: false }]
      : []),
    ...(UNIQUE[key] ?? []).map((columns) => ({
      name: `${table}_${columns.join("_")}_key`,
      columns,
      primary: false,
      partial: false,
    })),
  ];

  const checks: PlanCheck[] = (CHECKS[key] ?? []).map((c) => ({
    name: c.name,
    definition: c.definition,
    columns: [c.rule.column],
    rules: [c.rule],
    understood: true,
  }));

  const foreignKeys: PlanForeignKey[] = described.columns.flatMap((c) =>
    c.foreignKeys.map((ref): PlanForeignKey => {
      const rows = PARENT_ROWS[`${ref.schema}.${ref.table}`] ?? 10;
      const shown = Math.min(rows, MAX_PARENT_KEYS);
      return {
        name: ref.constraint,
        columns: [c.name],
        targetSchema: ref.schema,
        targetTable: ref.table,
        targetColumns: [ref.column],
        selfReference: ref.schema === schema && ref.table === table,
        parentKeys: Array.from({ length: shown }, (_, i) => [String(i + 1)]),
        parentsEmpty: rows === 0,
        moreParents: rows > shown,
        problem: null,
      };
    }),
  );

  return { schema, table, columns, uniqueSets, checks, foreignKeys };
}

// ---- Writing the rows ----------------------------------------------------------------------

interface WriteJob {
  startedAt: number;
  cancelledAt: number | null;
  request: GenerateRequest;
}

const writes = new Map<string, WriteJob>();
/// Rows per second the pretend server takes.
const WRITE_SPEED = 4_000;

export function startMockGenerate(request: GenerateRequest): string {
  const id = crypto.randomUUID();
  writes.set(id, { startedAt: Date.now(), cancelledAt: null, request });
  return id;
}

export function cancelMockGenerate(id: string): boolean {
  const job = writes.get(id);
  if (!job) return false;
  job.cancelledAt ??= Date.now();
  return true;
}

export function mockGenerateStatus(id: string): GenerateStatus {
  const job = writes.get(id);
  if (!job) throw appError("NOT_FOUND", `generate ${id} not found`);
  const { request } = job;
  const total = request.rows.length;
  const now = job.cancelledAt ?? Date.now();
  const sent = Math.min(total, Math.floor(((now - job.startedAt) / 1000) * WRITE_SPEED));
  const base = { rowsTotal: total, table: `${request.schema}.${request.table}`, error: null };
  // A value `fail` stands for a row the server refuses: the run stops there and keeps nothing.
  const bad = request.rows.findIndex((row) => row.includes("fail"));
  if (bad >= 0 && sent > bad) {
    return {
      ...base,
      state: "failed",
      rowsWritten: 0,
      error: appError(
        "DATABASE",
        `new row for relation "${request.table}" violates check constraint "${request.table}_check"`,
        { pgCode: "23514", detail: `Failing row contains (${request.rows[bad]?.join(", ")}).` },
      ),
    };
  }
  if (job.cancelledAt !== null && sent < total) {
    return { ...base, state: "cancelled", rowsWritten: 0 };
  }
  if (sent < total) return { ...base, state: "running", rowsWritten: sent };
  return { ...base, state: "done", rowsWritten: total };
}
