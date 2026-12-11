/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_CARDS,
  MAX_DIAGRAMS,
  diagramKey,
  mergePositions,
  movedCards,
  readAll,
  readPositions,
} from "./positions.ts";

const fresh = new Map([
  ["public.users", { x: 0, y: 0 }],
  ["public.orders", { x: 400, y: 0 }],
  ["public.notes", { x: 0, y: 300 }],
]);

test("a saved place wins; a new table gets the automatic one; a dropped table is forgotten", () => {
  const merged = mergePositions(fresh, {
    "public.orders": { x: 10, y: 20 },
    "public.gone": { x: 5, y: 5 },
  });
  assert.deepEqual(Object.fromEntries(merged), {
    "public.users": { x: 0, y: 0 },
    "public.orders": { x: 10, y: 20 },
    "public.notes": { x: 0, y: 300 },
  });
});

test("only cards that moved are kept", () => {
  const now = new Map([
    ["public.users", { x: 0.3, y: -0.2 }],
    ["public.orders", { x: 412.6, y: 8 }],
    ["public.notes", { x: 0, y: 300 }],
    ["billing.stub", { x: 1, y: 1 }],
  ]);
  assert.deepEqual(movedCards(now, fresh), { "public.orders": { x: 413, y: 8 } });
  assert.deepEqual(movedCards(fresh, fresh), {});
});

test("storage is read defensively", () => {
  assert.deepEqual(readPositions(null), {});
  assert.deepEqual(readPositions([1, 2]), {});
  assert.deepEqual(
    readPositions({
      ok: { x: 1, y: 2 },
      text: { x: "1", y: 2 },
      nan: { x: Number.NaN, y: 0 },
      far: { x: 2_000_000, y: 0 },
      missing: { x: 1 },
      nope: 7,
    }),
    { ok: { x: 1, y: 2 } },
  );
  const many = Object.fromEntries(
    Array.from({ length: MAX_CARDS + 50 }, (_, i) => [`t${i}`, { x: i, y: i }]),
  );
  assert.equal(Object.keys(readPositions(many)).length, MAX_CARDS);
});

test("empty and surplus diagrams are dropped, newest kept", () => {
  // 105 diagrams, then an empty one: the last 100 entries are read (d6…d104 and the empty one),
  // and the empty one is dropped.
  const all = Object.fromEntries(
    Array.from({ length: MAX_DIAGRAMS + 5 }, (_, i) => [`d${i}`, { a: { x: i, y: 0 } }]),
  );
  const withEmpty: Record<string, unknown> = { ...all, empty: {} };
  const read = readAll(withEmpty);
  assert.equal(Object.keys(read).length, MAX_DIAGRAMS - 1);
  assert.ok(!("d5" in read));
  assert.ok("d6" in read);
  assert.ok(`d${MAX_DIAGRAMS + 4}` in read);
  assert.ok(!("empty" in read));
});

test("the key tells connections, databases and schemas apart", () => {
  const a = diagramKey("c1", "app", "public");
  assert.notEqual(a, diagramKey("c2", "app", "public"));
  assert.notEqual(a, diagramKey("c1", "other", "public"));
  assert.notEqual(a, diagramKey("c1", "app", "billing"));
  // A name with the separator in it can't collide with two shorter names.
  assert.notEqual(diagramKey("c", "a/b", "s"), diagramKey("c", "a", "b/s"));
});
