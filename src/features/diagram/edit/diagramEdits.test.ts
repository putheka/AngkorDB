/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SchemaDiagram } from "@/bindings";

import {
  EMPTY_EDITS,
  addChange,
  applyChanges,
  buildSql,
  changesOf,
  columnKey,
  dependentsOf,
  describeChange,
  foreignKeyKey,
  undoChange,
  type DiagramChange,
  type EditList,
  type NewColumn,
} from "./diagramEdits.ts";

const col = (name: string, primaryKey = false, typeName = "bigint") => ({
  name,
  typeName,
  nullable: !primaryKey,
  primaryKey,
  unique: primaryKey,
});

const SHOP: SchemaDiagram = {
  schema: "public",
  truncated: false,
  tables: [
    { name: "users", kind: "table", columns: [col("id", true), col("email", false, "text")] },
    { name: "orders", kind: "table", columns: [col("id", true), col("user_id")] },
    { name: "report", kind: "view", columns: [col("total")] },
  ],
  foreignKeys: [
    {
      name: "orders_user_id_fkey",
      schema: "public",
      table: "orders",
      columns: ["user_id"],
      targetSchema: "public",
      targetTable: "users",
      targetColumns: ["id"],
    },
  ],
};

const newCol = (name: string, extra: Partial<NewColumn> = {}): NewColumn => ({
  name,
  typeName: "text",
  nullable: true,
  defaultValue: null,
  primaryKey: false,
  ...extra,
});

/** Add every change, failing the test if one is refused. */
function listOf(diagram: SchemaDiagram, changes: DiagramChange[]): EditList {
  let list = EMPTY_EDITS;
  for (const change of changes) {
    const added = addChange(diagram, list, change);
    assert.ok(added.ok, added.ok ? "" : added.error);
    list = added.list;
  }
  return list;
}

const sqlOf = (changes: DiagramChange[], diagram = SHOP) => {
  const built = buildSql(diagram, changes);
  assert.deepEqual(built.problems, []);
  return built.statements.map((s) => s.sql);
};

// ---- order -----------------------------------------------------------------------------------

test("statements come in a safe order whatever order the changes were made in", () => {
  const sql = sqlOf([
    {
      kind: "createTable",
      schema: "public",
      table: "items",
      columns: [
        newCol("id", { typeName: "bigint", nullable: false, primaryKey: true }),
        newCol("order_id", { typeName: "bigint" }),
      ],
    },
    { kind: "dropTable", schema: "public", table: "orders" },
    {
      kind: "addForeignKey",
      schema: "public",
      table: "items",
      name: "items_order_fk",
      columns: ["order_id"],
      targetSchema: "public",
      targetTable: "users",
      targetColumns: ["id"],
    },
    { kind: "dropColumn", schema: "public", table: "users", column: "email" },
    { kind: "addColumn", schema: "public", table: "users", column: newCol("name") },
    { kind: "renameTable", schema: "public", table: "users", to: "people" },
  ]);
  assert.deepEqual(sql, [
    'ALTER TABLE "public"."users" RENAME TO "people";',
    'CREATE TABLE "public"."items" (\n  "id" bigint NOT NULL,\n  "order_id" bigint,\n  PRIMARY KEY ("id")\n);',
    'ALTER TABLE "public"."people" ADD COLUMN "name" text;',
    'ALTER TABLE "public"."items" ADD CONSTRAINT "items_order_fk" FOREIGN KEY ("order_id") REFERENCES "public"."people" ("id");',
    'ALTER TABLE "public"."people" DROP COLUMN "email";',
    'DROP TABLE "public"."orders";',
  ]);
});

test("a key is dropped before a key with the same name is added", () => {
  const sql = sqlOf([
    { kind: "dropForeignKey", schema: "public", table: "orders", name: "orders_user_id_fkey" },
    {
      kind: "addForeignKey",
      schema: "public",
      table: "orders",
      name: "orders_user_id_fkey",
      columns: ["user_id"],
      targetSchema: "public",
      targetTable: "users",
      targetColumns: ["id"],
      onDelete: "cascade",
    },
  ]);
  assert.deepEqual(sql, [
    'ALTER TABLE "public"."orders" DROP CONSTRAINT "orders_user_id_fkey";',
    'ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users" ("id") ON DELETE CASCADE;',
  ]);
});

test("a swap of two column names goes through a parked name", () => {
  const sql = sqlOf([
    { kind: "renameColumn", schema: "public", table: "users", column: "id", to: "tmp" },
    { kind: "renameColumn", schema: "public", table: "users", column: "email", to: "id" },
    { kind: "renameColumn", schema: "public", table: "users", column: "tmp", to: "email" },
  ]);
  // Each rename is run only once the name it takes is free.
  const names = new Set(["id", "email"]);
  for (const line of sql) {
    const [, from, to] = /RENAME COLUMN "(.+)" TO "(.+)";/.exec(line) ?? [];
    assert.ok(from && to && names.has(from), line);
    assert.ok(!names.has(to), `${to} is still in use: ${line}`);
    names.delete(from);
    names.add(to);
  }
  assert.deepEqual([...names].sort(), ["email", "id"]);
});

// ---- quoting ---------------------------------------------------------------------------------

test("every name is quoted, including odd ones", () => {
  const sql = sqlOf([
    {
      kind: "createTable",
      schema: "public",
      table: 'Order "Items"',
      columns: [
        newCol("Unit Price", { typeName: "numeric(12,2)", nullable: false }),
        newCol("select"),
        newCol('weird"; DROP TABLE users; --'),
      ],
    },
  ]);
  assert.equal(
    sql[0],
    'CREATE TABLE "public"."Order ""Items""" (\n  "Unit Price" numeric(12,2) NOT NULL,\n  "select" text,\n  "weird""; DROP TABLE users; --" text\n);',
  );
});

test("a table in another schema is quoted in the key", () => {
  const sql = sqlOf([
    {
      kind: "addForeignKey",
      schema: "public",
      table: "orders",
      name: null,
      columns: ["id"],
      targetSchema: "Billing Data",
      targetTable: "Invoice",
      targetColumns: ["order id"],
    },
  ]);
  assert.deepEqual(sql, [
    'ALTER TABLE "public"."orders" ADD FOREIGN KEY ("id") REFERENCES "Billing Data"."Invoice" ("order id");',
  ]);
});

// ---- folding into CREATE TABLE ---------------------------------------------------------------

test("later changes to a new table fold into its CREATE TABLE", () => {
  const sql = sqlOf([
    {
      kind: "createTable",
      schema: "public",
      table: "tags",
      columns: [
        newCol("id", { typeName: "bigint", primaryKey: true }),
        newCol("label"),
        newCol("junk"),
      ],
    },
    {
      kind: "addColumn",
      schema: "public",
      table: "tags",
      column: newCol("color", { defaultValue: "'red'", nullable: false }),
    },
    { kind: "renameColumn", schema: "public", table: "tags", column: "label", to: "title" },
    {
      kind: "alterColumn",
      schema: "public",
      table: "tags",
      column: "title",
      typeName: "varchar(40)",
      nullable: false,
    },
    { kind: "dropColumn", schema: "public", table: "tags", column: "junk" },
    { kind: "renameTable", schema: "public", table: "tags", to: "labels" },
  ]);
  assert.deepEqual(sql, [
    'CREATE TABLE "public"."labels" (\n  "id" bigint NOT NULL,\n  "title" varchar(40) NOT NULL,\n  "color" text DEFAULT \'red\' NOT NULL,\n  PRIMARY KEY ("id")\n);',
  ]);
});

test("a table created and then dropped leaves nothing, with its keys", () => {
  const sql = sqlOf([
    {
      kind: "createTable",
      schema: "public",
      table: "tmp",
      columns: [newCol("a", { typeName: "bigint" })],
    },
    {
      kind: "addForeignKey",
      schema: "public",
      table: "tmp",
      name: null,
      columns: ["a"],
      targetSchema: "public",
      targetTable: "users",
      targetColumns: ["id"],
    },
    { kind: "dropTable", schema: "public", table: "tmp" },
  ]);
  assert.deepEqual(sql, []);
});

test("a column added and then dropped leaves nothing", () => {
  assert.deepEqual(
    sqlOf([
      { kind: "addColumn", schema: "public", table: "users", column: newCol("nick") },
      { kind: "dropColumn", schema: "public", table: "users", column: "nick" },
    ]),
    [],
  );
});

// ---- the column statements -------------------------------------------------------------------

test("a column change runs only what really changed", () => {
  const sql = sqlOf([
    {
      kind: "alterColumn",
      schema: "public",
      table: "users",
      column: "email",
      typeName: "varchar(200)",
      using: "email::varchar",
      nullable: false,
      defaultValue: "''",
    },
    {
      kind: "alterColumn",
      schema: "public",
      table: "orders",
      column: "user_id",
      typeName: "bigint",
      nullable: true,
    },
  ]);
  assert.deepEqual(sql, [
    'ALTER TABLE "public"."users" ALTER COLUMN "email" TYPE varchar(200) USING email::varchar;',
    'ALTER TABLE "public"."users" ALTER COLUMN "email" SET DEFAULT \'\';',
    'ALTER TABLE "public"."users" ALTER COLUMN "email" SET NOT NULL;',
  ]);
});

test("a change that puts a column back leaves no statement", () => {
  assert.deepEqual(
    sqlOf([
      {
        kind: "alterColumn",
        schema: "public",
        table: "users",
        column: "email",
        typeName: "integer",
        nullable: false,
      },
      {
        kind: "alterColumn",
        schema: "public",
        table: "users",
        column: "email",
        typeName: "TEXT ",
        nullable: true,
      },
    ]),
    [],
  );
});

test("a renamed column is changed under its new name, a dropped one under its old", () => {
  const sql = sqlOf([
    { kind: "renameColumn", schema: "public", table: "users", column: "email", to: "mail" },
    { kind: "alterColumn", schema: "public", table: "users", column: "mail", nullable: false },
    { kind: "renameColumn", schema: "public", table: "orders", column: "user_id", to: "buyer" },
    { kind: "dropColumn", schema: "public", table: "orders", column: "buyer" },
  ]);
  assert.deepEqual(sql, [
    'ALTER TABLE "public"."users" RENAME COLUMN "email" TO "mail";',
    'ALTER TABLE "public"."users" ALTER COLUMN "mail" SET NOT NULL;',
    'ALTER TABLE "public"."orders" DROP COLUMN "user_id";',
  ]);
});

test("a dropped table is dropped by the name it has in the database", () => {
  assert.deepEqual(
    sqlOf([
      { kind: "renameTable", schema: "public", table: "orders", to: "sales" },
      { kind: "dropTable", schema: "public", table: "sales" },
    ]),
    ['DROP TABLE "public"."orders";'],
  );
});

// ---- the diagram shows the result ------------------------------------------------------------

test("the diagram shows the result, with what changed marked", () => {
  const { diagram, marks, failed } = applyChanges(SHOP, [
    { kind: "renameTable", schema: "public", table: "users", to: "people" },
    { kind: "addColumn", schema: "public", table: "people", column: newCol("name") },
    {
      kind: "alterColumn",
      schema: "public",
      table: "people",
      column: "email",
      typeName: "varchar(9)",
    },
    { kind: "dropColumn", schema: "public", table: "orders", column: "id" },
    { kind: "createTable", schema: "public", table: "tags", columns: [newCol("id")] },
  ]);
  assert.deepEqual(failed, []);
  assert.deepEqual(
    diagram.tables.map((t) => t.name),
    ["people", "orders", "report", "tags"],
  );
  assert.equal(marks.tables.people?.state, "changed");
  assert.equal(marks.tables.people?.renamedFrom, "users");
  assert.equal(marks.tables.tags?.state, "new");
  assert.equal(marks.tables.report?.state, "unchanged");
  assert.equal(marks.columns[columnKey("people", "name")]?.state, "new");
  assert.deepEqual(marks.columns[columnKey("people", "email")], {
    state: "changed",
    renamedFrom: null,
    typeFrom: "text",
  });
  assert.equal(marks.columns[columnKey("orders", "id")]?.state, "dropped");
  assert.equal(diagram.tables.find((t) => t.name === "people")?.columns.at(-1)?.name, "name");
  // The key follows the renamed table, on both sides.
  assert.equal(diagram.foreignKeys[0]?.targetTable, "people");
});

test("new and dropped keys are marked, and a dropped column takes its key with it", () => {
  const dropKey = applyChanges(SHOP, [
    { kind: "dropForeignKey", schema: "public", table: "orders", name: "orders_user_id_fkey" },
  ]);
  assert.equal(
    dropKey.marks.foreignKeys[foreignKeyKey("orders", "orders_user_id_fkey")],
    "dropped",
  );

  const dropColumn = applyChanges(SHOP, [
    { kind: "dropColumn", schema: "public", table: "orders", column: "user_id" },
  ]);
  assert.equal(
    dropColumn.marks.foreignKeys[foreignKeyKey("orders", "orders_user_id_fkey")],
    "dropped",
  );
  // The server drops that key itself, so there is nothing to run for it.
  assert.deepEqual(
    buildSql(SHOP, [
      { kind: "dropColumn", schema: "public", table: "orders", column: "user_id" },
    ]).statements.map((s) => s.sql),
    ['ALTER TABLE "public"."orders" DROP COLUMN "user_id";'],
  );

  const added = applyChanges(SHOP, [
    {
      kind: "addForeignKey",
      schema: "public",
      table: "users",
      name: null,
      columns: ["id"],
      targetSchema: "public",
      targetTable: "orders",
      targetColumns: ["id"],
    },
  ]);
  assert.equal(added.marks.foreignKeys[foreignKeyKey("users", "users_id_fkey")], "new");
  assert.equal(added.diagram.foreignKeys.at(-1)?.name, "users_id_fkey");
});

// ---- problems --------------------------------------------------------------------------------

test("a change that can't apply is refused with the reason", () => {
  const refuse = (change: DiagramChange) => {
    const added = addChange(SHOP, EMPTY_EDITS, change);
    assert.ok(!added.ok);
    return added.error;
  };
  assert.match(
    refuse({ kind: "addColumn", schema: "public", table: "users", column: newCol("email") }),
    /already has a column email/,
  );
  assert.match(
    refuse({ kind: "dropColumn", schema: "public", table: "users", column: "nope" }),
    /no column nope/,
  );
  assert.match(
    refuse({ kind: "renameTable", schema: "public", table: "users", to: "orders" }),
    /already exists/,
  );
  assert.match(refuse({ kind: "dropTable", schema: "public", table: "ghosts" }), /no table ghosts/);
  assert.match(
    refuse({ kind: "addColumn", schema: "public", table: "report", column: newCol("x") }),
    /not a table/,
  );
  assert.match(
    refuse({
      kind: "addForeignKey",
      schema: "public",
      table: "orders",
      name: null,
      columns: ["id"],
      targetSchema: "public",
      targetTable: "users",
      targetColumns: ["id", "email"],
    }),
    /as many referenced columns/,
  );
  assert.match(
    refuse({ kind: "dropForeignKey", schema: "public", table: "orders", name: "nope" }),
    /no foreign key nope/,
  );
});

test("no SQL is produced while anything is wrong", () => {
  const wrong = (changes: DiagramChange[], pattern: RegExp) => {
    const built = buildSql(SHOP, changes);
    assert.equal(built.ok, false);
    assert.deepEqual(built.statements, []);
    assert.equal(built.sql, "");
    assert.ok(
      built.problems.some((p) => pattern.test(p)),
      built.problems.join(" | "),
    );
  };
  wrong(
    [
      {
        kind: "addColumn",
        schema: "public",
        table: "users",
        column: newCol("a", { typeName: "text; DROP TABLE users" }),
      },
    ],
    /not a type name/,
  );
  wrong(
    [
      {
        kind: "addColumn",
        schema: "public",
        table: "users",
        column: newCol("a", { typeName: "" }),
      },
    ],
    /Give the column a type/,
  );
  wrong(
    [
      {
        kind: "addColumn",
        schema: "public",
        table: "users",
        column: newCol("a", { defaultValue: "1; DROP TABLE users" }),
      },
    ],
    /";"/,
  );
  wrong(
    [
      {
        kind: "addColumn",
        schema: "public",
        table: "users",
        column: newCol("a", { defaultValue: "'open" }),
      },
    ],
    /never closed/,
  );
  wrong(
    [
      {
        kind: "addColumn",
        schema: "public",
        table: "users",
        column: newCol("a", { defaultValue: "1 -- x" }),
      },
    ],
    /comment/,
  );
  wrong(
    [{ kind: "addColumn", schema: "public", table: "users", column: newCol("  ") }],
    /Give the column a name/,
  );
  wrong(
    [{ kind: "addColumn", schema: "public", table: "users", column: newCol("x".repeat(64)) }],
    /63 bytes/,
  );
  wrong([{ kind: "createTable", schema: "public", table: "empty", columns: [] }], /no columns/);
  wrong(
    [{ kind: "renameTable", schema: "public", table: "users", to: "" }],
    /Give the table a name/,
  );
  wrong(
    [
      {
        kind: "alterColumn",
        schema: "public",
        table: "users",
        column: "email",
        typeName: "int",
        using: "x; y",
      },
    ],
    /USING/,
  );
});

test("dropping what a key points at is a problem until the key goes too", () => {
  const drop: DiagramChange = { kind: "dropTable", schema: "public", table: "users" };
  const built = buildSql(SHOP, [drop]);
  assert.equal(built.ok, false);
  assert.match(built.problems[0] ?? "", /orders \(user_id\) points at users, which is dropped/);

  const fixed = buildSql(SHOP, [
    { kind: "dropForeignKey", schema: "public", table: "orders", name: "orders_user_id_fkey" },
    drop,
  ]);
  assert.deepEqual(fixed.problems, []);
  assert.deepEqual(
    fixed.statements.map((s) => s.sql),
    [
      'ALTER TABLE "public"."orders" DROP CONSTRAINT "orders_user_id_fkey";',
      'DROP TABLE "public"."users";',
    ],
  );

  const column = buildSql(SHOP, [
    { kind: "dropColumn", schema: "public", table: "users", column: "id" },
  ]);
  assert.match(column.problems[0] ?? "", /users\.id, which is dropped/);
});

test("a key from another schema into a dropped table is a problem too", () => {
  const diagram: SchemaDiagram = {
    ...SHOP,
    foreignKeys: [
      ...SHOP.foreignKeys,
      {
        name: "inv_user_fk",
        schema: "billing",
        table: "invoices",
        columns: ["user_id"],
        targetSchema: "public",
        targetTable: "users",
        targetColumns: ["id"],
      },
    ],
  };
  const built = buildSql(diagram, [
    { kind: "dropForeignKey", schema: "public", table: "orders", name: "orders_user_id_fkey" },
    { kind: "dropTable", schema: "public", table: "users" },
  ]);
  assert.equal(built.ok, false);
  assert.match(built.problems[0] ?? "", /billing\.invoices still points at users/);
});

test("a dropped name can't be reused in the same run", () => {
  const built = buildSql(SHOP, [
    { kind: "dropColumn", schema: "public", table: "users", column: "email" },
    { kind: "addColumn", schema: "public", table: "users", column: newCol("email") },
  ]);
  assert.equal(built.ok, false);
  assert.match(built.problems[0] ?? "", /dropped and its name used again/);

  const table = buildSql(SHOP, [
    { kind: "dropForeignKey", schema: "public", table: "orders", name: "orders_user_id_fkey" },
    { kind: "dropTable", schema: "public", table: "orders" },
    { kind: "createTable", schema: "public", table: "orders", columns: [newCol("a")] },
  ]);
  assert.equal(table.ok, false);
  assert.match(table.problems[0] ?? "", /still used by a table that is dropped/);
});

test("a second primary key column on a table that has one is refused", () => {
  const built = buildSql(SHOP, [
    {
      kind: "addColumn",
      schema: "public",
      table: "users",
      column: newCol("code", { primaryKey: true }),
    },
  ]);
  assert.equal(built.ok, false);
  assert.match(built.problems[0] ?? "", /already has a primary key/);
});

test("warnings say what a change can lose, and none block the SQL", () => {
  const diagram: SchemaDiagram = {
    ...SHOP,
    tables: [
      ...SHOP.tables,
      { name: "logs", kind: "table", columns: [col("line", false, "text")] },
    ],
  };
  const built = buildSql(diagram, [
    { kind: "dropColumn", schema: "public", table: "users", column: "email" },
    {
      kind: "addColumn",
      schema: "public",
      table: "orders",
      column: newCol("total", { typeName: "numeric", nullable: false }),
    },
    { kind: "alterColumn", schema: "public", table: "orders", column: "user_id", nullable: false },
    { kind: "alterColumn", schema: "public", table: "orders", column: "id", typeName: "text" },
    { kind: "dropForeignKey", schema: "public", table: "orders", name: "orders_user_id_fkey" },
    { kind: "dropTable", schema: "public", table: "logs" },
  ]);
  assert.equal(built.ok, true);
  assert.deepEqual(built.warnings, [
    "Dropping users.email deletes its data.",
    "orders.id changes type with no USING: it fails if the values can't be cast.",
    "orders.user_id becomes NOT NULL: it fails if any row has NULL there.",
    "orders.total is NOT NULL with no default: adding it fails if orders has rows.",
    "Dropping logs deletes the table and all its rows.",
  ]);
  assert.deepEqual(
    built.statements.filter((s) => s.destructive).map((s) => s.stage),
    ["dropColumn", "dropTable"],
  );
});

test("a view can't be dropped or changed here", () => {
  const added = addChange(SHOP, EMPTY_EDITS, {
    kind: "dropTable",
    schema: "public",
    table: "report",
  });
  assert.ok(!added.ok);
});

// ---- the list and undo -----------------------------------------------------------------------

test("a change is added only when it applies to the list so far", () => {
  const list = listOf(SHOP, [
    { kind: "renameTable", schema: "public", table: "users", to: "people" },
  ]);
  const again = addChange(SHOP, list, {
    kind: "addColumn",
    schema: "public",
    table: "users",
    column: newCol("x"),
  });
  assert.ok(!again.ok);
  const fine = addChange(SHOP, list, {
    kind: "addColumn",
    schema: "public",
    table: "people",
    column: newCol("x"),
  });
  assert.ok(fine.ok);
  assert.equal(list.items.length, 1);
});

test("undo takes a change back and the later ones that depend on it", () => {
  const list = listOf(SHOP, [
    { kind: "createTable", schema: "public", table: "tags", columns: [newCol("id")] },
    { kind: "dropColumn", schema: "public", table: "users", column: "email" },
    { kind: "addColumn", schema: "public", table: "tags", column: newCol("label") },
    { kind: "renameTable", schema: "public", table: "tags", to: "labels" },
  ]);
  const [create, drop] = list.items;
  assert.ok(create && drop);

  assert.deepEqual(
    dependentsOf(SHOP, list, create.id).map((i) => i.change.kind),
    ["addColumn", "renameTable"],
  );
  assert.deepEqual(
    changesOf(undoChange(SHOP, list, create.id)).map((c) => c.kind),
    ["dropColumn"],
  );
  // An independent change goes alone.
  assert.deepEqual(
    changesOf(undoChange(SHOP, list, drop.id)).map((c) => c.kind),
    ["createTable", "addColumn", "renameTable"],
  );
  // And the diagram is back to what it was.
  const back = undoChange(SHOP, undoChange(SHOP, list, create.id), drop.id);
  assert.deepEqual(applyChanges(SHOP, changesOf(back)).diagram, SHOP);
  assert.deepEqual(buildSql(SHOP, changesOf(back)).statements, []);
});

test("ids stay unique after undo", () => {
  let list = listOf(SHOP, [
    { kind: "dropColumn", schema: "public", table: "users", column: "email" },
    { kind: "dropColumn", schema: "public", table: "orders", column: "id" },
  ]);
  const first = list.items[0];
  assert.ok(first);
  list = undoChange(SHOP, list, first.id);
  const added = addChange(SHOP, list, {
    kind: "dropColumn",
    schema: "public",
    table: "users",
    column: "email",
  });
  assert.ok(added.ok);
  const ids = added.list.items.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("every change reads as a line in the list", () => {
  const lines = (
    [
      { kind: "createTable", schema: "public", table: "t", columns: [] },
      { kind: "renameTable", schema: "public", table: "t", to: "u" },
      { kind: "dropTable", schema: "public", table: "t" },
      { kind: "addColumn", schema: "public", table: "t", column: newCol("c") },
      { kind: "renameColumn", schema: "public", table: "t", column: "c", to: "d" },
      { kind: "dropColumn", schema: "public", table: "t", column: "c" },
      {
        kind: "alterColumn",
        schema: "public",
        table: "t",
        column: "c",
        typeName: "int",
        nullable: false,
        defaultValue: null,
      },
      {
        kind: "addForeignKey",
        schema: "public",
        table: "t",
        name: null,
        columns: ["a"],
        targetSchema: "public",
        targetTable: "u",
        targetColumns: ["b"],
      },
      { kind: "dropForeignKey", schema: "public", table: "t", name: "k" },
    ] satisfies DiagramChange[]
  ).map(describeChange);
  assert.equal(new Set(lines).size, lines.length);
  assert.equal(lines[6], "Change t.c: type int, NOT NULL, no default");
});
