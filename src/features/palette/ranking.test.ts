/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  matchColumns,
  mergeHits,
  rank,
  readScope,
  type ColumnItem,
  type Kind,
  type Rankable,
} from "./ranking.ts";

const item = (kind: Kind, label: string): Rankable => ({ kind, label });

test("a sign at the start picks the scope and is not searched for", () => {
  assert.deepEqual(readScope("all", ">exp"), { scope: "commands", query: "exp" });
  assert.deepEqual(readScope("tables", "@ shop"), { scope: "databases", query: "shop" });
  assert.deepEqual(readScope("all", "#email"), { scope: "columns", query: "email" });
  assert.deepEqual(readScope("tables", "users"), { scope: "tables", query: "users" });
  assert.deepEqual(readScope("commands", ""), { scope: "commands", query: "" });
});

test("typing a table's name lists it first, then what can be done with it", () => {
  const items = [
    item("database", "users"),
    item("command", "Users and roles"),
    item("object", "users_archive"),
    item("object", "users"),
    item("query", "New users this week"),
  ];
  const about = [item("command", "Show the structure of users")];
  const labels = mergeHits([rank(items, "Users")], "Users", about, 50).map(
    ({ item: { kind, label } }) => `${kind}: ${label}`,
  );
  assert.deepEqual(labels.slice(0, 3), [
    "object: users",
    "command: Show the structure of users",
    "database: users",
  ]);
  assert.equal(labels.length, 6);
});

test("without such a table nothing is said about one", () => {
  const hits = mergeHits(
    [rank([item("object", "users")], "use")],
    "use",
    [item("command", "x")],
    9,
  );
  assert.deepEqual(
    hits.map((h) => h.item.label),
    ["users"],
  );
});

test("the best match wins whatever kind it is", () => {
  const items = [item("object", "stress_results"), item("schema", "stress")];
  assert.equal(rank(items, "stress")[0]?.item.kind, "schema");
});

test("columns are found by name, or by table and name", () => {
  const column = (table: string, label: string): ColumnItem => ({
    kind: "column",
    schema: "public",
    table,
    label,
    typeName: "text",
  });
  const columns = [column("orders", "email"), column("users", "email"), column("users", "id")];
  assert.equal(matchColumns(columns, "email", 10).length, 2);
  assert.deepEqual(
    matchColumns(columns, "users.em", 10).map((h) => h.item.table),
    ["users"],
  );
  assert.equal(matchColumns(columns, "public.users.", 10).length, 2);
  assert.equal(matchColumns(columns, "email", 1).length, 1);
});
