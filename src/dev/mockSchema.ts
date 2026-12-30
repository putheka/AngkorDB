/** Fake schema browsing for the in-browser mock backend: a small copy of `dev/seed.sql`. */
import type {
  ColumnInfo,
  ColumnIdentity,
  CompletionSchema,
  DatabaseHealth,
  DatabaseInfo,
  DatabaseTables,
  DbObject,
  IncomingForeignKey,
  ObjectKind,
  RowIdentity,
  SchemaDiagram,
  SchemaInfo,
  TableDescription,
} from "@/bindings";
import { STORE_TABLES } from "@/dev/mockStore";
import { appError, sleep, type Handler } from "@/dev/mockSupport";

let nextOid = 16400;

export function object(
  schema: string,
  name: string,
  kind: ObjectKind,
  rowEstimate: number | null = null,
  detail: string | null = null,
): DbObject {
  return { oid: nextOid++, schema, name, kind, rowEstimate, detail };
}

const OBJECTS: Record<string, DbObject[]> = {
  public: [
    object("public", "user_status", "enumType"),
    object("public", "greet", "function", null, "(p_name text DEFAULT 'world'::text) → text"),
    object("public", "order_total", "function", null, "(p_order_id bigint) → numeric"),
    object("public", "touch_updated_at", "function", null, "() → trigger"),
    object("public", "orders_id_seq", "sequence"),
    object("public", "app_settings", "table", 3),
    object("public", "event_log", "table", 4),
    object("public", "metrics_big", "table", 1_000_000),
    object("public", "order_items", "table", 3000),
    object("public", "orders", "table", 1000),
    object("public", "short_codes", "table", 3),
    object("public", "users", "table", 205),
    object("public", "wide_table", "table", 500),
    object("public", "user_order_totals", "view"),
  ],
  billing: [
    object("billing", "monthly_revenue", "materializedView", 4),
    object("billing", "invoice_no_seq", "sequence"),
    object("billing", "invoices", "table", 750),
  ],
};

/** Browser dev only: a schema with 1,200 tables and a few other objects, to try the sidebar at scale. */
const stress: DbObject[] = [
  ...Array.from({ length: 1200 }, (_, i) =>
    object("stress", `table_${String(i + 1).padStart(4, "0")}`, "table", (i + 1) * 37),
  ),
  ...Array.from({ length: 40 }, (_, i) => object("stress", `report_view_${i + 1}`, "view")),
];
OBJECTS["stress"] = stress;
OBJECTS["store"] = Object.keys(STORE_TABLES).map((name) => object("store", name, "table", 100));

export interface ColumnSpec {
  type: string;
  base?: string;
  pk?: boolean;
  notNull?: boolean;
  default?: string;
  identity?: ColumnIdentity;
  fk?: [table: string, column: string];
}

export interface TableSpec {
  kind: ObjectKind;
  columns: Record<string, ColumnSpec>;
  identity: RowIdentity;
  comment?: string;
}

const TABLES: Record<string, TableSpec> = {
  "public.users": {
    kind: "table",
    comment: "Every tricky Postgres type in one place",
    identity: { kind: "primaryKey", columns: ["id"] },
    columns: {
      id: { type: "bigint", pk: true, notNull: true, identity: "always" },
      email: { type: "citext", notNull: true },
      name: { type: "character varying(100)", base: "character varying" },
      status: { type: "user_status", notNull: true, default: "'active'::user_status" },
      is_admin: { type: "boolean", notNull: true, default: "false" },
      balance: { type: "numeric(20,6)", base: "numeric", notNull: true, default: "0" },
      big_counter: { type: "bigint" },
      tags: { type: "text[]" },
      profile: { type: "jsonb" },
      created_at: { type: "timestamp with time zone", notNull: true, default: "now()" },
    },
  },
  "public.orders": {
    kind: "table",
    identity: { kind: "primaryKey", columns: ["id"] },
    columns: {
      id: {
        type: "bigint",
        pk: true,
        notNull: true,
        default: "nextval('orders_id_seq'::regclass)",
      },
      user_id: { type: "bigint", notNull: true, fk: ["users", "id"] },
      status: { type: "text", notNull: true, default: "'pending'::text" },
      total: { type: "numeric(12,2)", base: "numeric", notNull: true, default: "0" },
    },
  },
  "public.order_items": {
    kind: "table",
    identity: { kind: "primaryKey", columns: ["order_id", "line_no"] },
    columns: {
      order_id: { type: "bigint", pk: true, notNull: true, fk: ["orders", "id"] },
      line_no: { type: "smallint", pk: true, notNull: true },
      product_sku: { type: "text", notNull: true },
      qty: { type: "integer", notNull: true },
    },
  },
  "public.event_log": {
    kind: "table",
    identity: { kind: "ctid" },
    columns: {
      occurred_at: { type: "timestamp with time zone", notNull: true },
      level: { type: "text", notNull: true },
      message: { type: "text" },
      payload: { type: "jsonb" },
    },
  },
  "public.metrics_big": {
    kind: "table",
    identity: { kind: "primaryKey", columns: ["id"] },
    columns: {
      id: { type: "bigint", pk: true, notNull: true, identity: "always" },
      recorded_at: { type: "timestamp with time zone", notNull: true },
      sensor: { type: "text", notNull: true },
      value: { type: "double precision" },
      meta: { type: "jsonb" },
    },
  },
  "public.wide_table": {
    kind: "table",
    comment: "100 columns, to check the grid with a wide table",
    identity: { kind: "primaryKey", columns: ["id"] },
    columns: {
      id: { type: "bigint", pk: true, notNull: true },
      ...Object.fromEntries(
        Array.from({ length: 99 }, (_, i): [string, ColumnSpec] => {
          const n = String(i + 1).padStart(2, "0");
          const kinds: ColumnSpec[] = [
            { type: "text" },
            { type: "integer" },
            { type: "numeric(12,2)", base: "numeric" },
            { type: "boolean" },
            { type: "timestamp with time zone" },
          ];
          return [`col_${n}`, kinds[i % kinds.length] ?? { type: "text" }];
        }),
      ),
    },
  },
  "public.user_order_totals": {
    kind: "view",
    identity: { kind: "readOnly", reason: "Views can't be edited." },
    columns: {
      user_id: { type: "bigint" },
      email: { type: "citext" },
      orders: { type: "bigint" },
      total_spent: { type: "numeric" },
    },
  },
};
for (const [name, spec] of Object.entries(STORE_TABLES)) TABLES[`store.${name}`] = spec;

/** Tables without a hand-written spec still open: an id and a name. */
const FALLBACK: TableSpec = {
  kind: "table",
  identity: { kind: "primaryKey", columns: ["id"] },
  columns: { id: { type: "bigint", pk: true, notNull: true }, name: { type: "text" } },
};

/** The OIDs Postgres really uses, so the grid aligns and draws mock columns like real ones. */
const TYPE_OIDS: Record<string, number> = {
  bigint: 20,
  smallint: 21,
  integer: 23,
  numeric: 1700,
  "double precision": 701,
  boolean: 16,
  date: 1082,
  json: 114,
  jsonb: 3802,
  text: 25,
  "timestamp with time zone": 1184,
  user_status: 16500,
};

function buildColumns(schema: string, spec: TableSpec): ColumnInfo[] {
  return Object.entries(spec.columns).map(([name, c], index) => ({
    name,
    position: index + 1,
    typeName: c.type,
    baseType: c.base ?? c.type,
    typeOid: TYPE_OIDS[c.base ?? c.type] ?? 25,
    nullable: !c.notNull,
    defaultValue: c.default ?? null,
    identity: c.identity ?? null,
    generated: false,
    isPrimaryKey: c.pk ?? false,
    comment: null,
    foreignKeys: c.fk
      ? [{ constraint: `fk_${name}`, schema, table: c.fk[0], column: c.fk[1] }]
      : [],
  }));
}

/** `describe_table` without the connection check; the mock rows are built from it too. */
export function mockDescribeTable(schema: string, table: string): TableDescription {
  const listed = OBJECTS[schema]?.find(
    (o) => o.name === table && ["table", "view", "materializedView"].includes(o.kind),
  );
  if (!listed) throw appError("NOT_FOUND", `table or view ${schema}.${table} not found`);

  const spec = TABLES[`${schema}.${table}`] ?? { ...FALLBACK, kind: listed.kind };
  return {
    schema,
    name: table,
    kind: spec.kind,
    comment: spec.comment ?? null,
    sizeBytes: listed.rowEstimate === null ? null : Math.ceil(listed.rowEstimate / 60) * 8192,
    columns: buildColumns(schema, spec),
    identity:
      listed.kind === "materializedView"
        ? { kind: "readOnly", reason: "Materialized views can't be edited." }
        : spec.identity,
  };
}

/** The ER diagram of a mock schema: its tables and views, and the keys between them. */
export function mockSchemaDiagram(schema: string): SchemaDiagram {
  const drawn = (OBJECTS[schema] ?? []).filter((o) =>
    ["table", "partitionedTable", "view", "materializedView", "foreignTable"].includes(o.kind),
  );
  const tables = drawn
    .map((o) => {
      const described = mockDescribeTable(schema, o.name);
      return {
        name: o.name,
        kind: o.kind,
        columns: described.columns.map((c) => ({
          name: c.name,
          typeName: c.typeName,
          nullable: c.nullable,
          primaryKey: c.isPrimaryKey,
          // Alone unique: the only column of the key.
          unique: c.isPrimaryKey && described.columns.filter((x) => x.isPrimaryKey).length === 1,
        })),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const foreignKeys: SchemaDiagram["foreignKeys"] = [];
  for (const [key, spec] of Object.entries(TABLES)) {
    const [owner = "", name = ""] = key.split(".");
    for (const [column, c] of Object.entries(spec.columns)) {
      // A mock key always points into the schema of the table that has it.
      if (c.fk && owner === schema) {
        foreignKeys.push({
          name: `fk_${column}`,
          schema: owner,
          table: name,
          columns: [column],
          targetSchema: owner,
          targetTable: c.fk[0],
          targetColumns: [c.fk[1]],
        });
      }
    }
  }
  return { schema, tables, foreignKeys, truncated: false };
}

/** The foreign keys of other mock tables that point at this one. */
export function mockIncomingForeignKeys(schema: string, table: string): IncomingForeignKey[] {
  const found: IncomingForeignKey[] = [];
  for (const [key, spec] of Object.entries(TABLES)) {
    const [owner = "", name = ""] = key.split(".");
    for (const [column, c] of Object.entries(spec.columns)) {
      // A mock key always points into the schema of the table that has it.
      if (c.fk && owner === schema && c.fk[0] === table) {
        found.push({
          constraint: `fk_${column}`,
          schema: owner,
          table: name,
          columns: [column],
          referencedColumns: [c.fk[1]],
        });
      }
    }
  }
  return found;
}

/** The `rowEstimate` the sidebar shows for a table, if it is listed. */
export function mockRowEstimate(schema: string, table: string): number | null {
  return OBJECTS[schema]?.find((o) => o.name === table)?.rowEstimate ?? null;
}

/** Handlers for the schema commands. `requireOpen` throws when the connection isn't open. */
export function createSchemaHandlers(requireOpen: (id: string) => void): Record<string, Handler> {
  const currentDatabase = new Map<string, string>();
  const databaseOf = (id: string) => currentDatabase.get(id) ?? DATABASES[0] ?? "";

  return {
    completion_schema: (args): CompletionSchema => {
      requireOpen(String(args["connectionId"]));
      const tables: CompletionSchema["tables"] = [];
      const functions: CompletionSchema["functions"] = [];
      for (const [schema, objects] of Object.entries(OBJECTS)) {
        for (const o of objects) {
          if (["table", "view", "materializedView"].includes(o.kind)) {
            const described = mockDescribeTable(schema, o.name);
            tables.push({
              schema,
              name: o.name,
              kind: o.kind,
              columns: described.columns.map((c) => ({
                name: c.name,
                typeName: c.typeName,
                comment: c.comment,
              })),
            });
          } else if (o.kind === "function") {
            functions.push({ schema, name: o.name, signature: o.detail ?? "()" });
          }
        }
      }
      const foreignKeys = Object.keys(OBJECTS).flatMap(
        (schema) => mockSchemaDiagram(schema).foreignKeys,
      );
      const enums = [{ typeName: "user_status", values: mockEnumValues() }];
      return { searchPath: ["public"], tables, functions, foreignKeys, enums };
    },

    schema_diagram: (args): SchemaDiagram => {
      requireOpen(String(args["connectionId"]));
      return mockSchemaDiagram(String(args["schema"]));
    },

    list_incoming_foreign_keys: (args): IncomingForeignKey[] => {
      requireOpen(String(args["connectionId"]));
      return mockIncomingForeignKeys(String(args["schema"]), String(args["table"]));
    },

    list_databases: (args) => {
      const id = String(args["connectionId"]);
      requireOpen(id);
      const current = databaseOf(id);
      return mockDatabases().map((name): DatabaseInfo => ({
        name,
        isCurrent: name === current,
      }));
    },

    switch_database: (args) => {
      const id = String(args["connectionId"]);
      requireOpen(id);
      const database = String(args["database"]);
      if (!DATABASES.includes(database)) {
        throw appError("POSTGRES", `database "${database}" does not exist`, { pgCode: "3D000" });
      }
      currentDatabase.set(id, database);
      return { serverVersion: "16.4", latencyMs: 9 };
    },

    list_schemas: (args) => {
      requireOpen(String(args["connectionId"]));
      const user: SchemaInfo[] = Object.keys(OBJECTS).map((name) => ({
        name,
        owner: "angkor",
        isSystem: false,
      }));
      const system: SchemaInfo[] = ["information_schema", "pg_catalog"].map((name) => ({
        name,
        owner: "angkor",
        isSystem: true,
      }));
      return args["includeSystem"] === true ? [...user, ...system] : user;
    },

    database_tables: async (args): Promise<DatabaseTables> => {
      requireOpen(String(args["connectionId"]));
      await sleep(400);
      const all = Object.values(OBJECTS)
        .flat()
        .filter((o) => ["table", "partitionedTable", "view", "materializedView"].includes(o.kind));
      const largest = all
        .filter((o) => o.kind === "table" && o.rowEstimate)
        .map((o) => ({
          schema: o.schema,
          name: o.name,
          kind: o.kind,
          rowEstimate: o.rowEstimate,
          bytes: 16_384 + (o.rowEstimate ?? 0) * 120,
        }))
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, Number(args["limit"]));
      return { count: all.length, largest };
    },
    database_health: async (args): Promise<DatabaseHealth> => {
      requireOpen(String(args["connectionId"]));
      await sleep(900);
      return { sizeBytes: 187_000_000, connections: 4 };
    },

    list_objects: (args) => {
      requireOpen(String(args["connectionId"]));
      return structuredClone(OBJECTS[String(args["schema"])] ?? []);
    },

    list_enum_values: (args) => {
      requireOpen(String(args["connectionId"]));
      // The one enum in the mock schema.
      const isEnum = (OBJECTS["public"] ?? []).some(
        (o) => o.kind === "enumType" && o.oid === args["typeOid"],
      );
      return isEnum || args["typeOid"] === 16500 ? mockEnumValues() : [];
    },

    describe_table: (args): TableDescription => {
      requireOpen(String(args["connectionId"]));
      return mockDescribeTable(String(args["schema"]), String(args["table"]));
    },
  };
}

// ---- Changing the object list (ANG-38) ---------------------------------------------------------

const unknownObject = (schema: string, name: string) =>
  appError("POSTGRES", `relation "${schema}.${name}" does not exist`, { pgCode: "42P01" });

/** A table made by the wizard: listed in the sidebar and described like the hand-written ones. */
export function mockCreateTable(
  schema: string,
  name: string,
  columns: {
    name: string;
    typeName: string;
    nullable: boolean;
    defaultValue: string | null;
    identity: ColumnIdentity | null;
    primaryKey: boolean;
  }[],
): void {
  const list = (OBJECTS[schema] ??= []);
  if (list.some((o) => o.name === name)) {
    throw appError("POSTGRES", `relation "${name}" already exists`, { pgCode: "42P07" });
  }
  list.push(object(schema, name, "table", 0));
  const key = columns.filter((c) => c.primaryKey).map((c) => c.name);
  TABLES[`${schema}.${name}`] = {
    kind: "table",
    identity: key.length > 0 ? { kind: "primaryKey", columns: key } : { kind: "ctid" },
    columns: Object.fromEntries(
      columns.map((c): [string, ColumnSpec] => [
        c.name,
        {
          type: c.typeName,
          pk: c.primaryKey,
          notNull: !c.nullable || c.primaryKey,
          ...(c.defaultValue ? { default: c.defaultValue } : {}),
          ...(c.identity ? { identity: c.identity } : {}),
        },
      ]),
    ),
  };
}

export function mockRenameObject(schema: string, name: string, newName: string): void {
  const list = OBJECTS[schema] ?? [];
  const index = list.findIndex((o) => o.name === name);
  const found = list[index];
  if (!found) throw unknownObject(schema, name);
  if (list.some((o) => o.name === newName)) {
    throw appError("POSTGRES", `relation "${newName}" already exists`, { pgCode: "42P07" });
  }
  list[index] = { ...found, name: newName };
  const spec = TABLES[`${schema}.${name}`];
  if (spec) {
    TABLES[`${schema}.${newName}`] = spec;
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete TABLES[`${schema}.${name}`];
  }
}

export function mockDropObject(schema: string, name: string): void {
  const list = OBJECTS[schema] ?? [];
  if (!list.some((o) => o.name === name)) throw unknownObject(schema, name);
  OBJECTS[schema] = list.filter((o) => o.name !== name);
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
  delete TABLES[`${schema}.${name}`];
}

export function mockHasObject(schema: string, name: string): boolean {
  return (OBJECTS[schema] ?? []).some((o) => o.name === name);
}

// ---- Definitions, sequences and the enum (ANG-39) ----------------------------------------------

/** The values of the one enum in the mock schema; an added value is appended or inserted. */
const ENUM_VALUES = ["active", "invited", "suspended"];
export const mockEnumValues = () => [...ENUM_VALUES];

export function mockAddEnumValue(
  value: string,
  position: { before: boolean; existing: string } | null,
  ifNotExists: boolean,
): void {
  if (ENUM_VALUES.includes(value)) {
    if (ifNotExists) return;
    throw appError("POSTGRES", `enum label "${value}" already exists`, { pgCode: "42710" });
  }
  const at = position ? ENUM_VALUES.indexOf(position.existing) : -1;
  if (position && at === -1) {
    throw appError("POSTGRES", `"${position.existing}" is not an existing enum label`, {
      pgCode: "22023",
    });
  }
  if (position) ENUM_VALUES.splice(position.before ? at : at + 1, 0, value);
  else ENUM_VALUES.push(value);
}

/** Show other sample objects than the test fixtures above (the demo on the website). */
export function replaceMockSchema(sample: {
  databases: string[];
  objects: Record<string, DbObject[]>;
  tables: Record<string, TableSpec>;
  sequences: Record<string, { last: string; called: boolean }>;
}): void {
  const swap = <T>(into: Record<string, T>, from: Record<string, T>) => {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    for (const key of Object.keys(into)) delete into[key];
    Object.assign(into, from);
  };
  swap(OBJECTS, sample.objects);
  swap(TABLES, sample.tables);
  swap(SEQUENCES, sample.sequences);
  DATABASES.splice(0, DATABASES.length, ...sample.databases);
}

/** What the mock sequences are at: the last value and whether it was handed out. */
const SEQUENCES: Record<string, { last: string; called: boolean }> = {
  "public.orders_id_seq": { last: "1000", called: true },
  "billing.invoice_no_seq": { last: "1000", called: false },
};

export function mockSequence(schema: string, name: string) {
  const state = SEQUENCES[`${schema}.${name}`];
  if (!state) throw unknownObject(schema, name);
  return state;
}

export function mockSetSequence(schema: string, name: string, value: string, called: boolean) {
  mockSequence(schema, name);
  SEQUENCES[`${schema}.${name}`] = { last: value, called };
}

// ---- Databases and schemas (ANG-40) -------------------------------------------------------------

/** The databases of the mock server; the current one is the connection's own. */
const DATABASES = ["angkordb_dev", "postgres"];
export const mockDatabases = () => [...DATABASES];

export function mockCreateDatabase(name: string): void {
  if (DATABASES.includes(name)) {
    throw appError("POSTGRES", `database "${name}" already exists`, { pgCode: "42P04" });
  }
  DATABASES.push(name);
}

export function mockDropDatabase(name: string): void {
  const at = DATABASES.indexOf(name);
  if (at === -1) {
    throw appError("POSTGRES", `database "${name}" does not exist`, { pgCode: "3D000" });
  }
  DATABASES.splice(at, 1);
}

export function mockCreateSchema(name: string): void {
  if (name in OBJECTS) {
    throw appError("POSTGRES", `schema "${name}" already exists`, { pgCode: "42P06" });
  }
  OBJECTS[name] = [];
}

export function mockRenameSchema(name: string, newName: string): void {
  const list = OBJECTS[name];
  if (!list) throw appError("POSTGRES", `schema "${name}" does not exist`, { pgCode: "3F000" });
  if (newName in OBJECTS) {
    throw appError("POSTGRES", `schema "${newName}" already exists`, { pgCode: "42P06" });
  }
  OBJECTS[newName] = list.map((o) => ({ ...o, schema: newName }));
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
  delete OBJECTS[name];
  for (const key of Object.keys(TABLES)) {
    if (key.startsWith(`${name}.`)) {
      const spec = TABLES[key];
      if (spec) TABLES[`${newName}.${key.slice(name.length + 1)}`] = spec;
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete TABLES[key];
    }
  }
}

export function mockDropSchema(name: string, cascade: boolean): void {
  const list = OBJECTS[name];
  if (!list) throw appError("POSTGRES", `schema "${name}" does not exist`, { pgCode: "3F000" });
  if (list.length > 0 && !cascade) {
    throw appError("POSTGRES", `cannot drop schema ${name} because other objects depend on it`, {
      pgCode: "2BP01",
      hint: "Use DROP ... CASCADE to drop the dependent objects too.",
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
  delete OBJECTS[name];
}
