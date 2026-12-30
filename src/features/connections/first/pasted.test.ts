import assert from "node:assert/strict";
import { test } from "node:test";

import type { DbObject, ObjectKind } from "@/bindings";

import { looksLikeConnection } from "../form.ts";
import { firstTable, holdsSecret } from "./pasted.ts";

test("what looks like a password is hidden, also in a URL that is broken", () => {
  for (const text of [
    "postgres://alice:s3cret@db/shop",
    "postgres://alice:s3cret@db/shop?sslmode=banana",
    "mysql://alice:12345x@db",
    "postgres://alice:12345@db/shop",
    "postgres://alice:p@ss/word@db/shop",
    'DATABASE_URL="postgres://alice:s@db/shop"',
    "PGPASSWORD=s3cret psql -h db",
    "psql 'host=db password=s3cret'",
    "PASSWD = x",
  ]) {
    assert.equal(holdsSecret(text), true, text);
  }
  for (const text of [
    "",
    "postgres://",
    "postgres://localhost:5432/shop",
    "postgres://localhost:5432",
    "postgres://localhost:5432?sslmode=require",
    "postgres://alice@localhost:5432/shop",
    "psql -h localhost -p 5432 shop",
    "PGPASSWORD=",
  ]) {
    assert.equal(holdsSecret(text), false, text);
  }
});

const object = (name: string, kind: ObjectKind, rowEstimate: number | null): DbObject => ({
  oid: 1,
  schema: "public",
  name,
  kind,
  rowEstimate,
  detail: null,
});

test("the table with the most rows comes first, and a view only when there is no table", () => {
  const view = object("totals", "view", null);
  const objects = [
    object("total", "function", null),
    view,
    object("tags", "table", null),
    object("users", "table", 20),
    object("events", "partitionedTable", 900),
    object("daily", "materializedView", 5000),
  ];
  assert.equal(firstTable(objects)?.name, "events");
  assert.equal(firstTable([object("a", "table", 0), object("b", "table", 0)])?.name, "a");
  assert.equal(firstTable([view]), view);
  assert.equal(firstTable([object("f", "function", null)]), null);
  assert.equal(firstTable([]), null);
});

test("a paste into the form is only taken over when it says where a database is", () => {
  for (const text of [
    " postgres://h/d",
    "POSTGRESQL://h/d",
    "$ psql -h db shop",
    "PGPASSWORD=x psql shop",
    "/opt/homebrew/bin/psql shop",
    "DATABASE_URL=postgres://h/d",
    'export DB = "postgresql://h/d"',
  ]) {
    assert.equal(looksLikeConnection(text), true, text);
  }
  for (const text of ["db.example.com", "s3cret=psql", "hello", "a psql tip", "KEY=value", ""]) {
    assert.equal(looksLikeConnection(text), false, text);
  }
});
