/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  booleanOfKey,
  isLong,
  likeText,
  matchingLabels,
  nextBoolean,
  placeOver,
} from "./editorRules.ts";

test("an editor is moved until all of it is in the window", () => {
  const area = { width: 1000, height: 600 };
  const size = { width: 300, height: 400 };
  const at = (x: number, y: number) => {
    const { left, top } = placeOver({ x, y, width: 100, height: 28 }, size, area);
    return [left, top];
  };
  assert.deepEqual(at(200, 100), [200, 100]);
  assert.deepEqual(at(950, 580), [692, 192]);
  assert.deepEqual(at(-40, -10), [8, 8]);
  // Taller than the window: from the top, and it scrolls.
  const tall = placeOver({ x: 0, y: 300, width: 9, height: 9 }, { width: 300, height: 900 }, area);
  assert.deepEqual([tall.top, tall.maxHeight], [8, 584]);
});

test("Space goes through yes, no and NULL", () => {
  const value = (text: string) => ({ kind: "value" as const, text });
  assert.deepEqual(nextBoolean(value("true"), true), value("false"));
  assert.deepEqual(nextBoolean(value("false"), true), { kind: "null" });
  assert.deepEqual(nextBoolean({ kind: "null" }, true), value("true"));
  assert.deepEqual(nextBoolean(value("false"), false), value("true"));
  assert.deepEqual(nextBoolean({ kind: "default" }, false), value("true"));
  assert.equal(booleanOfKey("Y"), "true");
  assert.equal(booleanOfKey("0"), "false");
  assert.equal(booleanOfKey("x"), null);
});

test("labels are filtered, the ones that start with it first", () => {
  const labels = ["inactive", "active", "Banned"];
  assert.deepEqual(matchingLabels(labels, "act"), ["active", "inactive"]);
  assert.deepEqual(matchingLabels(labels, " BAN "), ["Banned"]);
  assert.deepEqual(matchingLabels(labels, ""), labels);
  assert.deepEqual(matchingLabels(labels, "x"), []);
});

test("what is long, and what LIKE would read as a wildcard", () => {
  assert.equal(isLong("short"), false);
  assert.equal(isLong("x".repeat(301)), true);
  assert.equal(isLong("a\n".repeat(8)), true);
  assert.equal(likeText("50%_a\\b"), "50\\%\\_a\\\\b");
});
