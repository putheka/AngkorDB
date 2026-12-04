/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { environmentTag, isCareful } from "./environment.ts";

test("the tag is the group in capitals, in the connection's color", () => {
  assert.deepEqual(environmentTag({ group: "Work", color: "red" }), {
    label: "WORK",
    color: "red",
  });
});

test("a connection without a group has no tag", () => {
  assert.equal(environmentTag({ group: null, color: "green" }), null);
  assert.equal(environmentTag({ group: "   ", color: "green" }), null);
});

test("only red means careful", () => {
  assert.equal(isCareful({ color: "red" }), true);
  assert.equal(isCareful({ color: "yellow" }), false);
  assert.equal(isCareful({ color: "none" }), false);
});
