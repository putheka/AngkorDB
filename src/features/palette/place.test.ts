/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { placePalette, PREVIEW_FROM, PREVIEW_WIDTH } from "./place.ts";

test("it opens on its field, its box where the field is", () => {
  const field = { left: 487, top: 8, width: 356, height: 28 };
  assert.deepEqual(placePalette({ ...field, left: 622 }, 1470), { left: 512, top: 4, width: 576 });
  assert.equal(placePalette({ ...field, top: 40 }, 1200).top, 30);
});

test("it never covers the window buttons, nor leaves the window", () => {
  assert.equal(placePalette({ left: 100, top: 8, width: 200, height: 28 }, 1200).left, 84);
  const right = placePalette({ left: 800, top: 8, width: 290, height: 28 }, 1090);
  assert.equal(right.left + right.width, 1082);
  assert.deepEqual(placePalette(null, 500), { left: 84, top: 4, width: 408 });
});

test("a wide window keeps room for the preview, a narrow one doesn't", () => {
  const field = { left: 370, top: 8, width: 356, height: 28 };
  const wide = placePalette(field, PREVIEW_FROM);
  assert.ok(wide.left + wide.width + 8 + PREVIEW_WIDTH <= PREVIEW_FROM - 8);
  const narrow = placePalette(field, PREVIEW_FROM - 1);
  assert.equal(narrow.left, 260);
  assert.equal(narrow.width, wide.width);
});
