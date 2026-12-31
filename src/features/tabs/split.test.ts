import assert from "node:assert/strict";
import test from "node:test";

import {
  besideSide,
  fits,
  halves,
  neighbourOf,
  placeBeside,
  settleSplit,
  shareIn,
  validShare,
  type Shown,
} from "./split.ts";

const ids = ["a", "b", "c"];
/** `a` on the left with the focus, `b` on the right. */
const two: Shown = { ids, activeId: "a", split: { other: "b", otherIs: "right" } };
const one: Shown = { ids, activeId: "a", split: null };

test("each half has its tab, wherever the focus is", () => {
  assert.deepEqual(halves(two), { left: "a", right: "b" });
  assert.deepEqual(halves({ activeId: "b", split: { other: "a", otherIs: "left" } }), {
    left: "a",
    right: "b",
  });
  assert.deepEqual(halves(one), { left: "a", right: null });
  assert.deepEqual(halves({ activeId: null, split: null }), { left: null, right: null });
});

test("going to the tab in the other half moves the focus and nothing else", () => {
  const after = { ...two, activeId: "b" };
  const split = settleSplit(two, after);
  assert.deepEqual(split, { other: "a", otherIs: "left" });
  assert.deepEqual(halves({ activeId: "b", split }), halves(two));
});

test("another tab takes the place of the front one, the other half stays", () => {
  const after = { ...two, activeId: "c" };
  assert.deepEqual(halves({ ...after, split: settleSplit(two, after) }), { left: "c", right: "b" });
});

test("a half whose tab is closed is gone", () => {
  // The other half.
  assert.equal(settleSplit(two, { ...two, ids: ["a", "c"] }), null);
  // The front one: the other tab comes forward, alone.
  assert.equal(settleSplit(two, { ...two, ids: ["b", "c"], activeId: "b" }), null);
  assert.equal(settleSplit(two, { ids: [], activeId: null, split: two.split }), null);
});

test("a tab dropped on a half has the focus there, beside what was in front", () => {
  const right = placeBeside(one, "c", "right");
  assert.ok(right);
  assert.deepEqual(halves(right), { left: "a", right: "c" });
  assert.equal(right.activeId, "c");
  // The front tab itself: its neighbour comes beside it.
  const self = placeBeside(one, "a", "right");
  assert.ok(self);
  assert.deepEqual(halves(self), { left: "b", right: "a" });
  assert.equal(placeBeside({ ids: ["a"], activeId: "a", split: null }, "a", "left"), null);
});

test("with two halves a dropped tab replaces one, or the two change places", () => {
  const replaced = placeBeside(two, "c", "right");
  assert.ok(replaced);
  assert.deepEqual(halves(replaced), { left: "a", right: "c" });
  const swapped = placeBeside(two, "b", "left");
  assert.ok(swapped);
  assert.deepEqual(halves(swapped), { left: "b", right: "a" });
  const same = placeBeside(two, "a", "left");
  assert.ok(same);
  assert.deepEqual(halves(same), { left: "a", right: "b" });
});

test("small rules: neighbours, the half that gets filled, widths", () => {
  assert.equal(neighbourOf(ids, "b"), "c");
  assert.equal(neighbourOf(ids, "c"), "b");
  assert.equal(neighbourOf(["a"], "a"), null);
  assert.equal(besideSide(one), "right");
  assert.equal(besideSide({ split: { other: "a", otherIs: "left" } }), "left");
  assert.equal(validShare(0.02), 0.15);
  assert.equal(validShare("wide"), 0.5);
  assert.equal(fits(567), false);
  assert.equal(fits(568), true);
  // 0.62 of 612 would leave 230 for the right half.
  assert.equal(Math.round(612 * (1 - shareIn(620, 0.62))), 280);
  assert.equal(shareIn(1008, 0.62), 0.62);
});
