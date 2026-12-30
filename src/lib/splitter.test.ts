/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { followed, GIVE, within } from "./splitter.ts";

test("between its limits the edge is where the pointer is", () => {
  for (const asked of [220, 300, 480]) {
    assert.deepEqual(followed(asked, 220, 480), { size: asked, hide: false });
  }
});

test("past them it gives way less and less, never by much", () => {
  const at = (asked: number) => followed(asked, 220, 480).size;
  const [first, second, third] = [at(490) - 480, at(500) - at(490), at(510) - at(500)];
  assert.ok(first > 0 && second > 0);
  assert.ok(second <= first && third <= second);
  assert.ok(at(5000) <= 480 + GIVE);
  assert.ok(at(-5000) >= 220 - GIVE && at(200) < 220);
});

test("far below the smallest size it is to be hidden", () => {
  assert.equal(followed(150, 220, 480).hide, false);
  assert.equal(followed(100, 220, 480).hide, true);
});

test("without room for the limits the smallest size wins", () => {
  assert.equal(within(300, 220, 100), 220);
  assert.equal(within(300.4, 220, 480), 300);
  assert.equal(followed(220, 220, 100).size, 220);
});
