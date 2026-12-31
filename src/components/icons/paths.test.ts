/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { typeKind } from "../../features/grid/columnHeader.ts";
import { INDEX_PATH, KEY_PATH, LINK_PATH, OBJECT_PATHS, TYPE_PATHS, UNIQUE_PATH } from "./paths.ts";

test("no two signs are drawn alike", () => {
  const all = [
    ...Object.values(OBJECT_PATHS),
    ...Object.values(TYPE_PATHS),
    KEY_PATH,
    LINK_PATH,
    INDEX_PATH,
    UNIQUE_PATH,
  ];
  assert.equal(new Set(all).size, all.length);
  for (const path of all) assert.match(path, /^M[-\d.,\sMLHVCSQAZmlhvcsqaz]+$/);
});

test("every type of PostgreSQL has a sign, and one it doesn't know gets the plain one", () => {
  const types: Record<string, readonly string[]> = {
    number: ["smallint", "integer", "bigint", "numeric(10,2)", "real", "double precision", "money"],
    text: ["text", "character varying(20)", "character(3)", "name", "xml"],
    boolean: ["boolean"],
    time: ["date", "time without time zone", "timestamp with time zone", "interval"],
    json: ["json", "jsonb"],
    uuid: ["uuid"],
    binary: ["bytea", "bit(8)", "bit varying"],
    network: ["inet", "cidr", "macaddr"],
    array: ["integer[]", "text[]"],
    other: ["point", "polygon", "tsvector", "int4range", "pg_lsn", "made up"],
  };
  for (const [kind, names] of Object.entries(types)) {
    for (const name of names) assert.equal(typeKind(name), kind, name);
  }
  assert.equal(typeKind("order_status", 24_000), "custom");
});
