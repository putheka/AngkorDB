/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { firstFrom, likePattern, needleOf, search, step, type FindSource } from "./search.ts";

const source: FindSource = {
  columns: [
    { name: "id" },
    { name: "name" },
    { name: "note" },
    { name: "at", shownAs: (value) => value.replace("2026-12-30", "30 Dec 2026") },
  ],
  rows: [
    ["1", "Ana", "about ana", "2026-12-30"],
    ["2", null, "ANA again", "2026-01-01"],
    ["3", "Bo", null, "2026-01-02"],
  ],
  newRows: [{ values: { name: { kind: "value", text: "Hana" }, note: { kind: "default" } } }],
  overrides: new Map([["2:1", { kind: "value", text: "Diana" }]]),
  // `note` is hidden, and `name` stands before `id`.
  shown: [1, 0, 3],
};

function run(from: FindSource, query: string) {
  const looking = search(from, needleOf(query));
  for (;;) {
    const { done, value } = looking.next();
    if (done && value) return value;
  }
}

test("matches row by row, whatever the case, with staged values and new rows", () => {
  const found = run(source, "AnA");
  assert.deepEqual(found.matches, [
    { row: 0, col: 0, column: 1 },
    { row: 1, col: 0, column: 1 },
    { row: 3, col: 0, column: 1 },
  ]);
  assert.deepEqual(found.hidden, [{ column: "note", count: 2 }]);
  // What was there before the edit is not on screen any more, and NULL is not a text.
  assert.equal(run(source, "bo").matches.length, 0);
  assert.equal(run(source, "null").matches.length, 0);
  assert.deepEqual(run(source, ""), { matches: [], hidden: [] });
});

test("a date is found as it is written and as it is stored", () => {
  assert.deepEqual(run(source, "30 dec").matches, [{ row: 1, col: 2, column: 3, written: true }]);
  assert.deepEqual(run(source, "2026-12-30").matches, [{ row: 1, col: 2, column: 3 }]);
});

test("next and previous go around the end", () => {
  const { matches } = run(source, "ana");
  assert.equal(firstFrom(matches, null), 0);
  assert.equal(firstFrom(matches, { row: 1, col: 0 }), 1);
  assert.equal(firstFrom(matches, { row: 1, col: 1 }), 2);
  assert.equal(firstFrom(matches, { row: 9, col: 0 }), 0);
  assert.equal(step(matches, { row: 1, col: 0 }, 1), 2);
  assert.equal(step(matches, { row: 3, col: 0 }, 1), 0);
  assert.equal(step(matches, { row: 0, col: 0 }, -1), 2);
  assert.equal(step([], null, 1), -1);
});

test("signs of a pattern are only themselves", () => {
  assert.equal(likePattern("50%_a\\b"), "%50\\%\\_a\\\\b%");
});

test("5,000 rows of 20 columns", () => {
  const rows = Array.from({ length: 5000 }, (_, r) =>
    Array.from({ length: 20 }, (_, c) => `Some value ${r} of column ${c}`),
  );
  const columns = Array.from({ length: 20 }, (_, c) => ({ name: `c${c}` }));
  const big = { columns, rows, newRows: [], overrides: new Map(), shown: [...columns.keys()] };
  const from = performance.now();
  assert.equal(run(big, "value 4999 ").matches.length, 20);
  const took = performance.now() - from;
  assert.ok(took < 400, `${took} ms`);
});
