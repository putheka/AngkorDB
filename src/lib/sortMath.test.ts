/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  advance,
  askedFor,
  atRest,
  held,
  placed,
  speedOf,
  type Slot,
  type Spring,
} from "./sortMath.ts";

const slots = (...sizes: number[]): Slot[] => {
  let start = 0;
  return sizes.map((size) => {
    const slot = { start, size };
    start += size + 4;
    return slot;
  });
};

const run = (spring: Spring, seconds: number, dt: number) => {
  let now = spring;
  const seen = [now.x];
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    now = advance(now, dt);
    seen.push(now.x);
  }
  return { now, seen };
};

test("the spring comes home without a bounce, whatever the frame rate", () => {
  const from: Spring = { x: 100, v: 0, target: 0 };
  const { now, seen } = run(from, 0.45, 1 / 60);
  assert.ok(atRest(now), JSON.stringify(now));
  assert.ok(seen.every((x, i) => x >= -0.001 && x <= (seen[i - 1] ?? 100)));
  const slow = run(from, 0.2, 0.05).now;
  const fast = run(from, 0.2, 0.01).now;
  assert.ok(Math.abs(slow.x - fast.x) < 1e-6);
});

test("the speed of the hand goes on, and then comes back", () => {
  const { now, seen } = run({ x: 0, v: 2000, target: 0 }, 0.6, 1 / 60);
  assert.ok(Math.max(...seen) > 10);
  assert.ok(atRest(now));
});

test("an item gives way once its middle is passed, also when sizes differ", () => {
  const list = slots(100, 40, 200);
  assert.deepEqual(placed(list, 0, 0), { to: 0, shifts: [0, 0, 0] });
  // The right edge is at 100; the middle of the second is at 124.
  assert.equal(placed(list, 0, 23).to, 0);
  assert.deepEqual(placed(list, 0, 25), { to: 1, shifts: [0, -104, 0] });
  assert.deepEqual(placed(list, 0, 500), { to: 2, shifts: [0, -104, -104] });
  assert.deepEqual(placed(list, 2, -60), { to: 1, shifts: [0, 204, 0] });
  assert.equal(placed(list, 2, -500).to, 0);
  assert.deepEqual(placed(slots(50), 0, 80), { to: 0, shifts: [0] });
});

test("past the ends it gives way less and less", () => {
  const list = slots(100, 100, 100);
  assert.equal(held(list, 1, 50), 50);
  assert.equal(held(list, 1, 104), 104);
  const [a, b, c] = [held(list, 1, 114), held(list, 1, 204), held(list, 1, 2000)];
  assert.ok(a > 104 && a < 114 && b > a && c > b && c < 104 + 33);
  assert.ok(held(list, 0, -50) < 0 && held(list, 0, -50) > -33);
});

test("caught past the end, an item doesn't jump", () => {
  const list = slots(100, 100, 100);
  for (const x of [-120, -10, 0, 60, 104, 110, 130]) {
    assert.ok(Math.abs(held(list, 1, askedFor(list, 1, x)) - x) < 1e-6, String(x));
  }
});

test("only the end of a drag gives its speed", () => {
  const samples = [
    { at: 0, x: 0 },
    { at: 950, x: 10 },
    { at: 1000, x: 60 },
  ];
  assert.equal(speedOf(samples, 1000), 1000);
  // The pointer rested before it was let go.
  assert.equal(speedOf(samples, 1200), 0);
  assert.equal(speedOf([], 0), 0);
});
