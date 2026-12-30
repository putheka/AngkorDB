import assert from "node:assert/strict";
import { test } from "node:test";

import { nextPlace } from "./move.ts";
import { recentSql } from "./recentSql.ts";

// Two columns: three items on the left, two on the right.
const places = [
  { x: 0, y: 0 },
  { x: 0, y: 32 },
  { x: 0, y: 64 },
  { x: 400, y: 0 },
  { x: 400, y: 32 },
];

test("up and down follow the reading order and stop at the ends", () => {
  assert.equal(nextPlace(places, 0, "ArrowDown"), 1);
  assert.equal(nextPlace(places, 2, "ArrowDown"), 3);
  assert.equal(nextPlace(places, 4, "ArrowDown"), 4);
  assert.equal(nextPlace(places, 0, "ArrowUp"), 0);
  assert.equal(nextPlace(places, 1, "End"), 4);
});

test("left and right go to the item beside it", () => {
  assert.equal(nextPlace(places, 1, "ArrowRight"), 4);
  assert.equal(nextPlace(places, 2, "ArrowRight"), 4);
  assert.equal(nextPlace(places, 3, "ArrowLeft"), 0);
  assert.equal(nextPlace(places, 0, "ArrowLeft"), 0);
  assert.equal(nextPlace(places, 0, "a"), null);
});

test("a statement run again and again is listed once, and failed ones are left out", () => {
  const entry = (id: number, sql: string, ok = true) => ({
    id,
    connectionId: "1",
    sql,
    ranAt: 0,
    durationMs: 1,
    ok,
    times: 1,
    rows: null,
    moreRows: false,
    changes: false,
  });
  const found = recentSql(
    [
      entry(5, "SELECT  1"),
      entry(4, "select 1"),
      entry(3, "SELEC 2", false),
      entry(2, "SELECT 3"),
      entry(1, "SELECT 4"),
    ],
    2,
  );
  assert.deepEqual(
    found.map((e) => e.id),
    [5, 2],
  );
});
