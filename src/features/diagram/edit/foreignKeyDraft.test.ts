/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SchemaDiagram } from "@/bindings";

import { checkForeignKey, typesCompatible } from "./foreignKeyDraft.ts";

const col = (
  name: string,
  typeName = "bigint",
  extra: { primaryKey?: boolean; unique?: boolean } = {},
) => ({
  name,
  typeName,
  nullable: true,
  primaryKey: extra.primaryKey ?? false,
  unique: extra.unique ?? false,
});

const DIAGRAM: SchemaDiagram = {
  schema: "public",
  truncated: false,
  tables: [
    {
      name: "users",
      kind: "table",
      columns: [
        col("id", "bigint", { primaryKey: true, unique: true }),
        col("email", "citext", { unique: true }),
        col("name", "text"),
      ],
    },
    {
      name: "orders",
      kind: "table",
      columns: [
        col("id", "bigint", { primaryKey: true, unique: true }),
        col("user_id"),
        col("note", "text"),
      ],
    },
    {
      name: "order_items",
      kind: "table",
      columns: [
        col("order_id", "bigint", { primaryKey: true }),
        col("line_no", "smallint", { primaryKey: true }),
      ],
    },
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

const end = (table: string, column: string, schema = "public") => ({ schema, table, column });
const check = (from: [string, string], to: [string, string], dropped = new Set<string>()) =>
  checkForeignKey(DIAGRAM, end(...from), end(...to), dropped);

test("a column pointing at a unique column of another table is fine", () => {
  assert.equal(check(["order_items", "order_id"], ["orders", "id"]), null);
  // Unique constraints count, not only primary keys; types of one kind are compatible.
  assert.equal(
    check(["orders", "note"], ["users", "email"]),
    "orders.note is text but users.email is citext: PostgreSQL can't compare them.",
  );
  assert.equal(check(["orders", "user_id"], ["orders", "id"]), null);
});

test("a column that is not unique on its own is refused with the reason", () => {
  assert.match(
    check(["orders", "user_id"], ["users", "name"]) ?? "",
    /users\.name is not unique on its own/,
  );
  assert.match(
    check(["orders", "id"], ["order_items", "order_id"]) ?? "",
    /only part of a composite primary key/,
  );
});

test("types that can't be compared are refused", () => {
  assert.match(
    check(["orders", "note"], ["users", "id"]) ?? "",
    /orders\.note is text but users\.id is bigint/,
  );
  assert.equal(typesCompatible("integer", "bigint"), true);
  assert.equal(typesCompatible("character varying(20)", "text"), true);
  assert.equal(typesCompatible("numeric(12,2)", "bigint"), true);
  assert.equal(typesCompatible("text[]", "text"), false);
  assert.equal(typesCompatible("uuid", "text"), false);
  assert.equal(typesCompatible("user_status", "user_status"), true);
  assert.equal(typesCompatible("timestamp with time zone", "date"), true);
});

test("views, other schemas, missing things and the same column are refused", () => {
  assert.match(check(["report", "total"], ["users", "id"]) ?? "", /report is not a table/);
  assert.match(check(["orders", "user_id"], ["report", "total"]) ?? "", /report is not a table/);
  assert.match(
    checkForeignKey(DIAGRAM, end("orders", "user_id"), end("invoices", "id", "billing")) ?? "",
    /another schema/,
  );
  assert.match(
    checkForeignKey(DIAGRAM, end("invoices", "id", "billing"), end("users", "id")) ?? "",
    /another schema/,
  );
  assert.match(check(["orders", "nope"], ["users", "id"]) ?? "", /no column nope/);
  assert.match(check(["ghost", "id"], ["users", "id"]) ?? "", /no table ghost/);
  assert.match(check(["users", "id"], ["users", "id"]) ?? "", /point at itself/);
});

test("a key that is already there is refused, unless it is marked to be dropped", () => {
  assert.match(
    check(["orders", "user_id"], ["users", "id"]) ?? "",
    /already points at users\.id \(orders_user_id_fkey\)/,
  );
  // Drawn again after a drop: the new key replaces it.
  assert.equal(
    check(["orders", "user_id"], ["users", "id"], new Set(["orders.orders_user_id_fkey"])),
    null,
  );
});
