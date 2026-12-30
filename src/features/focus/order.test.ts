import assert from "node:assert/strict";
import { test } from "node:test";

import { lineStartingWith, nextArea } from "./order.ts";

test("F6 goes around the areas that are there, ⇧F6 the other way", () => {
  const all = ["details", "content", "bar", "sidebar"] as const;
  assert.equal(nextArea(all, "sidebar", false), "content");
  assert.equal(nextArea(all, "content", false), "bar");
  assert.equal(nextArea(all, "details", false), "sidebar");
  assert.equal(nextArea(all, "sidebar", true), "details");
  assert.equal(nextArea(["sidebar", "content"], "content", false), "sidebar");
  assert.equal(nextArea(["content"], "content", false), "content");
});

test("from nowhere F6 goes to the content", () => {
  assert.equal(nextArea(["sidebar", "content"], null, false), "content");
  assert.equal(nextArea(["sidebar", "content"], "bar", true), "content");
  assert.equal(nextArea(["sidebar"], null, false), "sidebar");
  assert.equal(nextArea([], null, false), null);
});

test("letters jump to the line that starts with them", () => {
  const labels = ["public", "orders", null, "order_items", "Users", "user_totals"];
  assert.equal(lineStartingWith(labels, 0, "o"), 1);
  assert.equal(lineStartingWith(labels, 1, "o"), 3);
  assert.equal(lineStartingWith(labels, 3, "oo"), 1);
  // The word grows: the line it is on may still be the one.
  assert.equal(lineStartingWith(labels, 1, "or"), 1);
  assert.equal(lineStartingWith(labels, 1, "order_"), 3);
  assert.equal(lineStartingWith(labels, -1, "USER_"), 5);
  assert.equal(lineStartingWith(labels, 5, "u"), 4);
  assert.equal(lineStartingWith(labels, 2, "x"), -1);
  assert.equal(lineStartingWith([], -1, "x"), -1);
});
