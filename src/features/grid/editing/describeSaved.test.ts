import assert from "node:assert/strict";
import { test } from "node:test";

import { describeSaved } from "./describeSaved.ts";

test("a save says how many rows, and which kinds when it was more than edits", () => {
  assert.deepEqual(describeSaved({ updated: 3, deleted: 0, inserted: [] }), {
    title: "Saved 3 rows",
    description: undefined,
  });
  assert.deepEqual(describeSaved({ updated: 0, deleted: 1, inserted: [] }), {
    title: "Saved 1 row",
    description: "1 deleted",
  });
  assert.deepEqual(describeSaved({ updated: 1, deleted: 2, inserted: [[], []] }), {
    title: "Saved 5 rows",
    description: "1 changed · 2 added · 2 deleted",
  });
});
