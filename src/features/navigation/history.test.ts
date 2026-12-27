/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { HISTORY_LIMIT, emptyHistory, travel, visit } from "./history.ts";

const all = () => true;
const walked = ["a", "b", "c"].reduce(visit<string>, emptyHistory<string>());

test("back and forward retrace the same places", () => {
  const back = travel(walked, -1, "d", all);
  assert.ok(back);
  assert.equal(back.target, "c");
  assert.deepEqual(back.history, { back: ["a", "b"], forward: ["d"] });
  const again = travel(back.history, 1, "c", all);
  assert.equal(again?.target, "d");
  assert.deepEqual(again?.history, { back: ["a", "b", "c"], forward: [] });
});

test("several steps at once keep every place in order", () => {
  const far = travel(walked, -3, "d", all);
  assert.equal(far?.target, "a");
  assert.deepEqual(far?.history, { back: [], forward: ["d", "c", "b"] });
});

test("a place that is gone is skipped", () => {
  const back = travel(walked, -1, "d", (place) => place !== "c");
  assert.equal(back?.target, "b");
});

test("with nowhere to go there is nothing to do", () => {
  assert.equal(travel(emptyHistory<string>(), -1, "a", all), null);
  assert.equal(travel(walked, 1, "d", all), null);
});

test("going somewhere new forgets forward, and old places fall off the end", () => {
  const back = travel(walked, -1, "d", all);
  assert.ok(back);
  assert.deepEqual(visit(back.history, "c").forward, []);
  let long = emptyHistory<number>();
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) long = visit(long, i);
  assert.equal(long.back.length, HISTORY_LIMIT);
  assert.equal(long.back[0], 5);
});
