import assert from "node:assert/strict";
import { test } from "node:test";

import { matchTypes, PG_TYPES, windowOf } from "./pgTypes.ts";

test("a type is found by its name and by what it is called elsewhere", () => {
  assert.deepEqual(matchTypes("bool", PG_TYPES), ["boolean"]);
  assert.deepEqual(matchTypes("string", PG_TYPES), ["text", "varchar(255)"]);
  assert.equal(matchTypes("datetime", PG_TYPES).includes("timestamptz"), true);
  // What starts with it comes before what only has it inside.
  assert.deepEqual(matchTypes("int", PG_TYPES), ["integer", "interval", "bigint", "smallint"]);
  assert.deepEqual(matchTypes("moo", [...PG_TYPES, "mood"]), ["mood"]);
  assert.deepEqual(matchTypes("nothing like it", PG_TYPES), []);
});

test("a finished type shows them all, to pick another", () => {
  assert.equal(matchTypes("text", PG_TYPES).length, PG_TYPES.length);
  assert.equal(matchTypes("", PG_TYPES).length, PG_TYPES.length);
});

test("the marked type is always among the shown ones", () => {
  assert.deepEqual(windowOf(3, 0, 8), [0, 3]);
  assert.deepEqual(windowOf(20, -1, 8), [0, 8]);
  assert.deepEqual(windowOf(20, 19, 8), [12, 20]);
  for (let i = 0; i < 20; i++) {
    const [from, to] = windowOf(20, i, 8);
    assert.ok(from <= i && i < to && to - from === 8);
  }
});
