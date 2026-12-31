import assert from "node:assert/strict";
import { test } from "node:test";

import { EMPTY_CHANGES, setCell, setCells, type RowRef } from "./changes.ts";
import { back, forward, MAX_STEPS, NO_STEPS, step, type Steps } from "./steps.ts";

test("undo goes back one step at a time, redo forward again", () => {
  let steps: Steps<string> = step(step(NO_STEPS, "a"), "b"); // now "c"
  const one = back(steps, "c");
  assert.equal(one?.now, "b");
  const two = back(one?.steps ?? NO_STEPS, "b");
  assert.equal(two?.now, "a");
  assert.equal(back(two?.steps ?? NO_STEPS, "a"), null);
  const again = forward(two?.steps ?? NO_STEPS, "a");
  assert.equal(again?.now, "b");
  assert.equal(forward(again?.steps ?? NO_STEPS, "b")?.now, "c");
  // Something new after an undo: there is nothing to do again.
  steps = step(again?.steps ?? NO_STEPS, "b");
  assert.equal(forward(steps, "x"), null);
  assert.equal(back(steps, "x")?.now, "b");
});

test("the oldest steps are forgotten", () => {
  let steps: Steps<number> = NO_STEPS;
  for (let i = 0; i < MAX_STEPS + 5; i++) steps = step(steps, i);
  assert.equal(steps.past.length, MAX_STEPS);
  assert.equal(steps.past[0], 5);
});

test("many cells at once are the same as one after the other", () => {
  const ref = (id: string): RowRef => ({ kind: "key", columns: ["id"], values: [id] });
  const value = (text: string) => ({ kind: "value" as const, text });
  const start = setCell(EMPTY_CHANGES, ref("1"), "name", "old", value("staged"));
  const cells = [
    { ref: ref("1"), column: "name", original: "old", value: value("old") }, // back to what it was
    { ref: ref("2"), column: "name", original: "b", value: value("B") },
    { ref: ref("2"), column: "note", original: null, value: value("n") },
    { ref: ref("3"), column: "name", original: "c", value: value("c") }, // no change at all
  ];
  const oneByOne = cells.reduce(
    (acc, c) => setCell(acc, c.ref, c.column, c.original, c.value),
    start,
  );
  assert.deepEqual(setCells(start, cells), oneByOne);
  assert.deepEqual(Object.keys(oneByOne.updates), ['k:["2"]']);
});
