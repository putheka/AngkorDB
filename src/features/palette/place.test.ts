/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { placePalette } from "./place.ts";

test("it opens on its field, its box where the field is", () => {
  const field = { left: 487, top: 8, width: 356, height: 28 };
  assert.deepEqual(placePalette(field, 1200), { left: 377, top: 4, width: 576 });
  assert.equal(placePalette({ ...field, top: 40 }, 1200).top, 30);
});

test("it never covers the window buttons, nor leaves the window", () => {
  assert.equal(placePalette({ left: 100, top: 8, width: 200, height: 28 }, 1200).left, 84);
  const right = placePalette({ left: 900, top: 8, width: 290, height: 28 }, 1200);
  assert.equal(right.left + right.width, 1192);
  assert.deepEqual(placePalette(null, 500), { left: 84, top: 4, width: 408 });
});
