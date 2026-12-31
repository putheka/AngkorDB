/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { STRONGEST, toneOf } from "./accent.ts";

test("a color gives its hue, and is never stronger than the app's own", () => {
  assert.equal(Math.round(toneOf("#ff0000")?.hue ?? -1), 29);
  assert.equal(Math.round(toneOf("#0000ff")?.hue ?? -1), 264);
  assert.equal(toneOf("#FFC600")?.chroma, STRONGEST);
  assert.ok((toneOf("#8899aa")?.chroma ?? 1) < 0.05);
});

test("gray stays gray, and what is no color is left alone", () => {
  assert.deepEqual(toneOf("#8c8c8c"), { hue: 0, chroma: 0 });
  for (const text of ["", "red", "#fff", "#12345g", "#1234567"]) assert.equal(toneOf(text), null);
});
