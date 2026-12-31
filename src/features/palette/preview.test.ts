/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ConnectionConfig, DbObject, SavedQuery } from "../../bindings.ts";
import { objectOf, previewSql, subjectOf } from "./preview.ts";

const object = (oid: number, name: string, kind: DbObject["kind"] = "table"): DbObject => ({
  oid,
  schema: "public",
  name,
  kind,
  rowEstimate: null,
  detail: null,
});
const query: SavedQuery = {
  id: 7,
  connectionId: null,
  name: "Late orders",
  description: "",
  folder: "",
  sql: "SELECT 1",
  createdAt: null,
};
const connection: ConnectionConfig = {
  id: "a:b",
  name: "Prod",
  host: "db",
  port: 5432,
  user: "u",
  database: "d",
  sslMode: "prefer",
  color: "red",
  group: null,
  safeMode: "confirm",
  hasPassword: false,
};
const known = {
  objects: [object(1, "orders"), object(2, "orders.old"), object(3, "greet", "function")],
  queries: [query],
  connections: [connection],
};
const about = (value: string) => {
  const subject = subjectOf(value, known);
  if (subject?.kind !== "table") return subject?.kind ?? null;
  return subject.column === null
    ? subject.object.name
    : `${subject.object.name} > ${subject.column}`;
};

test("a table is found from every row that stands for it", () => {
  assert.equal(about("recent:table:1"), "orders");
  assert.equal(about("hit:table:1"), "orders");
  assert.equal(about("row:1"), "orders");
  assert.equal(about("tab:table:public.orders"), "orders");
  assert.equal(about("column:public.orders.id"), "orders > id");
  assert.equal(about("column:public.orders.old.id"), "orders.old > id");
});

test("saved queries and connections are found by their id", () => {
  assert.equal(about("query:7"), "query");
  assert.equal(about("connection:a:b"), "connection");
});

test("everything else has no preview", () => {
  for (const value of [
    "",
    "command:x",
    "hit:function:3",
    "hit:table:3",
    "tab:query:1",
    "query:9",
  ]) {
    assert.equal(about(value), null, value);
  }
});

test("a very long script is cut", () => {
  assert.equal(previewSql("SELECT 1"), "SELECT 1");
  assert.equal(previewSql("x".repeat(1e6)).length, 4001);
});

test("a row stands for an object when something can be done with it", () => {
  const name = (value: string) => objectOf(value, known.objects)?.name ?? null;
  assert.equal(name("hit:table:1"), "orders");
  assert.equal(name("column:public.orders.id"), "orders");
  // It has no preview, but its source can be opened.
  assert.equal(name("hit:function:3"), "greet");
  for (const value of ["", "command:x", "query:7", "connection:a:b", "hit:table:3"]) {
    assert.equal(name(value), null, value);
  }
});
