import assert from "node:assert/strict";
import { test } from "node:test";

import { quotingHint, suggestColumn, type KnownTable } from "./suggestColumn.ts";

const table = (schema: string, name: string, typeName: string): KnownTable => ({
  schema,
  name,
  columns: [{ name: "id", typeName }],
});
const tables = [
  table("billing", "users", "uuid"),
  table("public", "users", "integer"),
  table("public", "categories", "bigint"),
  { schema: "public", name: "notes", columns: [{ name: "body", typeName: "text" }] },
];
const type = (name: string) => suggestColumn(name, tables, "public")?.typeName ?? null;

test("the name says the type", () => {
  assert.equal(type("created_at"), "timestamptz");
  assert.equal(type("createdAt"), "timestamptz");
  assert.equal(type("due_date"), "date");
  assert.equal(type("is_admin"), "boolean");
  assert.equal(type("unit_price"), "numeric(12,2)");
  assert.equal(type("settings"), "jsonb");
  assert.equal(type("id"), "bigint");
});

test("other names say nothing", () => {
  for (const name of ["", "email", "island", "format", "discount", "country", "history", "page"]) {
    assert.equal(type(name), null, name);
  }
});

test("user_id is the type of users.id, in the same schema first", () => {
  const target = { schema: "public", table: "users", column: "id" };
  assert.deepEqual(suggestColumn("user_id", tables, "public"), { typeName: "integer", target });
  assert.equal(suggestColumn("userId", tables, "billing")?.typeName, "uuid");
  assert.equal(suggestColumn("category_id", tables, "public")?.target?.table, "categories");
  // No such table, or one without a column to point at.
  for (const name of ["parent_id", "note_id"]) {
    assert.deepEqual(suggestColumn(name, tables, "public"), { typeName: "bigint", target: null });
  }
});

test("names that need quotes are told, with one that doesn't", () => {
  assert.equal(quotingHint("order_items"), null);
  assert.equal(quotingHint(""), null);
  assert.equal(quotingHint("Order Items")?.plain, "order_items");
  assert.match(quotingHint("Order Items")?.why ?? "", /"Order Items"/);
  assert.equal(quotingHint("user")?.plain, null);
  assert.match(quotingHint("user")?.why ?? "", /word of SQL/);
  assert.equal(quotingHint("2024")?.plain, null);
});
