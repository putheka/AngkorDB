/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CompletionSchema } from "../../../bindings.ts";
import { returnAccepts } from "./accept.ts";
import { analyze } from "./analyze.ts";
import { buildIndex, shortName, suggest } from "./suggest.ts";

const column = (name: string, typeName = "bigint", comment: string | null = null) => ({
  name,
  typeName,
  comment,
});
const table = (name: string, columns: CompletionSchema["tables"][number]["columns"]) => ({
  schema: "public",
  name,
  kind: "table" as const,
  columns,
});
const fk = (from: string, columns: string[], to: string, targetColumns: string[]) => ({
  schema: "public",
  table: from,
  columns,
  targetSchema: "public",
  targetTable: to,
  targetColumns,
});
const index = buildIndex({
  searchPath: ["public"],
  tables: [
    table("users", [
      column("id"),
      column("status", "user_status", "Whether they can sign in"),
      column("manager_id"),
    ]),
    table("orders", [column("id"), column("user_id")]),
    table("paths", [column("p", "path")]),
    table("order_items", [column("order_id"), column("line")]),
    table("Item Notes", [column("Order"), column("line")]),
  ],
  functions: [],
  foreignKeys: [
    fk("orders", ["user_id"], "users", ["id"]),
    fk("order_items", ["order_id"], "orders", ["id"]),
    fk("users", ["manager_id"], "users", ["id"]),
    fk("Item Notes", ["Order", "line"], "order_items", ["order_id", "line"]),
  ],
  enums: [
    { typeName: "user_status", values: ["active", "it's off"] },
    { typeName: "path", values: ["a\\'b"] },
  ],
});

/** `|` is the cursor. */
const contextOf = (sql: string) => analyze(sql.replace("|", ""), sql.indexOf("|"));
const offers = (sql: string, type: string) =>
  suggest(index, contextOf(sql))
    .filter((s) => s.type === type)
    .map((s) => s.insert);

test("after JOIN: the whole line from the foreign key, in either direction", () => {
  assert.deepEqual(offers("SELECT * FROM orders o JOIN |", "join"), [
    "users u ON o.user_id = u.id",
    "order_items oi ON oi.order_id = o.id",
  ]);
  // Without short names in the statement there are none in the line either.
  assert.deepEqual(offers("SELECT * FROM orders JOIN |", "join"), [
    "users ON orders.user_id = users.id",
    "order_items ON order_items.order_id = orders.id",
  ]);
  // The list is the same while a name is typed (the editor narrows it).
  assert.equal(offers("SELECT * FROM orders o LEFT JOIN us| WHERE true", "join").length, 2);
  // FROM is not a join.
  assert.deepEqual(offers("SELECT * FROM |", "join"), []);
});

test("a table joined to itself needs a second name; composite keys and quotes are kept", () => {
  const self = offers("SELECT * FROM users JOIN |", "join");
  assert.ok(self.includes("users u ON users.manager_id = u.id"));
  assert.ok(self.includes("users u ON u.manager_id = users.id"));
  assert.ok(
    offers("SELECT * FROM order_items oi JOIN |", "join").includes(
      '"Item Notes" in2 ON in2."Order" = oi.order_id AND in2.line = oi.line',
    ),
  );
});

test("after ON: the condition alone", () => {
  assert.deepEqual(offers("SELECT * FROM users u JOIN orders o ON |", "join"), [
    "o.user_id = u.id",
  ]);
  assert.deepEqual(offers("SELECT * FROM orders o JOIN users u ON |", "join"), [
    "o.user_id = u.id",
  ]);
});

test("short names: initials, never one that is taken or a word of SQL", () => {
  assert.equal(shortName("order_items", new Set()), "oi");
  assert.equal(shortName("users", new Set(["u"])), "u2");
  assert.equal(shortName("orders_new", new Set()), "on2");
  assert.equal(shortName("2024", new Set()), "t");
});

test("a comparison with an enum offers its values, quoted once", () => {
  const values = ["'active'", "'it''s off'"];
  for (const sql of [
    "SELECT * FROM users WHERE status = |",
    "SELECT * FROM users u WHERE u.status <> |",
    "SELECT * FROM users WHERE status IN (|",
    "SELECT * FROM users WHERE status NOT IN ('active', |",
    "UPDATE users SET status = |",
    "SELECT * FROM users WHERE status = 'ac|",
    "SELECT * FROM users WHERE status = 'ac|'",
    "SELECT * FROM users WHERE status IN ('active', 'i|') ORDER BY 1",
  ]) {
    assert.deepEqual(offers(sql, "value"), values, sql);
  }
  for (const sql of [
    "SELECT * FROM users WHERE id = |",
    "SELECT * FROM users WHERE status > |",
    "SELECT * FROM orders WHERE status = |",
    "SELECT * FROM users WHERE status = 'active' AND |",
    "SELECT coalesce(status, |",
  ]) {
    assert.deepEqual(offers(sql, "value"), [], sql);
  }
  const closed = contextOf("SELECT * FROM users WHERE status = 'ac|'");
  assert.deepEqual(offers("SELECT * FROM paths WHERE p = |", "value"), ["E'a\\\\''b'"]);
  assert.ok(closed.kind === "value" && closed.closed && closed.prefix === "ac");
});

test("the column's comment is its note", () => {
  const status = suggest(index, contextOf("SELECT st| FROM users")).find(
    (s) => s.label === "status",
  );
  assert.equal(status?.note, "Whether they can sign in");
  assert.deepEqual([status?.detail, status?.owner], ["user_status", "users"]);
});

test("a column that two tables have is written with its table", () => {
  const written = suggest(index, contextOf("SELECT | FROM orders o JOIN users ON true"))
    .filter((s) => s.type === "column")
    .map((s) => s.insert);
  assert.deepEqual(written, ["o.id", "user_id", "users.id", "status", "manager_id"]);
  assert.deepEqual(offers("SELECT | FROM orders o", "column"), ["id", "user_id"]);
});

test("Return takes only what was typed toward or chosen", () => {
  const accepts = (sql: string, labels: string[], moved = false) =>
    returnAccepts({ moved, context: contextOf(sql), labels });
  // A word that is on its way to the first entry.
  assert.equal(accepts("SELECT * FROM us|", ["users"]), true);
  // The list opened by itself, nothing typed.
  assert.equal(accepts("SELECT * FROM users WHERE status = |", ["active"]), false);
  assert.equal(accepts("SELECT * FROM orders o JOIN |", ["users u ON o.user_id = u.id"]), false);
  assert.equal(
    accepts("SELECT * FROM orders o JOIN |", ["users u ON o.user_id = u.id"], true),
    true,
  );
  // A finished word, a column or a keyword.
  assert.equal(accepts("SELECT * FROM users ORDER BY id|", ["id", "identity"]), false);
  assert.equal(accepts("SELECT * FROM users ORDER BY id DESC|", ["desc", "describe"]), false);
  // A name of their own.
  assert.equal(accepts("SELECT * FROM orders o|", ["order", "on"]), false);
  assert.equal(accepts("SELECT id AS st|", ["status"]), false);
  assert.equal(accepts("SELECT * FROM a, public.orders o|", ["order"]), false);
  // After a finished name, a keyword is typed like any other word.
  assert.equal(accepts("SELECT * FROM orders o whe|", ["where"]), true);
});
