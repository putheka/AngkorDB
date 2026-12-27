/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ColumnInfo } from "../../bindings.ts";
import { columnFacts, typeKind, usesMono } from "./columnHeader.ts";

test("the type's kind is read from its name, whatever its size", () => {
  assert.equal(typeKind("bigint"), "number");
  assert.equal(typeKind("numeric(20,6)"), "number");
  assert.equal(typeKind("character varying(100)"), "text");
  assert.equal(typeKind("citext", 24_000), "text");
  assert.equal(typeKind("timestamp(3) with time zone"), "time");
  assert.equal(typeKind("interval"), "time");
  assert.equal(typeKind("jsonb"), "json");
  assert.equal(typeKind("text[]"), "array");
  assert.equal(typeKind("user_status", 24_000), "custom");
  assert.equal(typeKind("point", 600), "other");
});

const info: ColumnInfo = {
  name: "user_id",
  position: 2,
  typeName: "bigint",
  baseType: "bigint",
  typeOid: 20,
  nullable: false,
  defaultValue: null,
  identity: null,
  generated: false,
  isPrimaryKey: false,
  comment: null,
  foreignKeys: [{ constraint: "fk", schema: "public", table: "users", column: "id" }],
};

test("a result column's tooltip only knows the type", () => {
  assert.deepEqual(columnFacts("bigint"), ["bigint"]);
});

test("a table column's tooltip says where it points, whether NULL fits and its default", () => {
  assert.deepEqual(columnFacts("bigint", info), ["bigint", "References users.id", "Never NULL"]);
  assert.deepEqual(
    columnFacts("text", {
      ...info,
      foreignKeys: [],
      nullable: true,
      isPrimaryKey: true,
      defaultValue: "'a'::text",
    }),
    ["text", "Primary key", "Can be NULL", "Default 'a'::text"],
  );
});

test("numbers, dates and ids are monospace; names and states are not", () => {
  for (const type of ["bigint", "numeric(20,6)", "uuid", "jsonb", "date", "text[]", "inet"]) {
    assert.equal(usesMono(typeKind(type)), true, type);
  }
  for (const type of ["text", "character varying(100)", "boolean"]) {
    assert.equal(usesMono(typeKind(type)), false, type);
  }
  assert.equal(usesMono(typeKind("user_status", 24_000)), false);
});
