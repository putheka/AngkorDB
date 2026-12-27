import assert from "node:assert/strict";
import test from "node:test";

import { frontAfterClose } from "./rail.ts";

test("closing a connection brings the next one forward, else the previous one", () => {
  assert.equal(frontAfterClose(["a", "b", "c"], "b"), "c");
  assert.equal(frontAfterClose(["a", "b", "c"], "c"), "b");
  assert.equal(frontAfterClose(["a", "b"], "a"), "b");
});

test("closing the only connection leaves none", () => {
  assert.equal(frontAfterClose(["a"], "a"), null);
  assert.equal(frontAfterClose(["a"], "zzz"), null);
});
