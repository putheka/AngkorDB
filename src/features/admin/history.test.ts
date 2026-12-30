/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cacheHits,
  HISTORY_MS,
  linesOf,
  overallCacheHits,
  type Reading,
  readingOf,
  withReading,
} from "./history.ts";

const reading = (at: number, extra: Partial<Reading> = {}): Reading => ({
  at,
  connections: 5,
  maxConnections: 100,
  longest: null,
  hit: 0,
  read: 0,
  ...extra,
});

test("five minutes are remembered, no more", () => {
  let history: Reading[] = [];
  for (let at = 0; at <= HISTORY_MS + 10_000; at += 2000)
    history = withReading(history, reading(at));
  assert.equal(history[0]?.at, 10_000);
  assert.equal(history.at(-1)?.at, HISTORY_MS + 10_000);
});

test("the longest query is one that runs, and not the one that asks", () => {
  const backend = {
    pid: 1,
    database: null,
    user: null,
    application: "",
    client: null,
    state: "active",
    waitEventType: null,
    waitEvent: null,
    stateSecs: 4,
    transactionSecs: null,
    query: "",
    blockedBy: [],
    lockWait: null,
    isSelf: false,
  };
  const activity = (backends: (typeof backend)[]) => ({
    backends,
    maxConnections: 100,
    blocksHit: 1,
    blocksRead: 2,
  });
  const idle = { ...backend, state: "idle", stateSecs: 900 };
  const self = { ...backend, isSelf: true, stateSecs: 70 };
  assert.equal(readingOf(activity([backend, idle, self]), 0).longest, 4);
  assert.equal(readingOf(activity([idle, self]), 0).longest, null);
  assert.equal(readingOf(activity([idle, self]), 0).connections, 2);
});

test("cache hits are the share between two readings, not since the server started", () => {
  const history = [
    reading(0, { hit: 1000, read: 1000 }),
    reading(2000, { hit: 1090, read: 1010 }),
    reading(4000, { hit: 1090, read: 1010 }), // nothing was read
    reading(6000, { hit: 5, read: 5 }), // the statistics were reset
    reading(8000, { hit: 15, read: 5 }),
  ];
  assert.deepEqual(
    cacheHits(history).map((p) => p.value),
    [0.9, null, null, 1],
  );
  assert.equal(overallCacheHits(history), 100 / 110);
  assert.equal(overallCacheHits(history.slice(0, 1)), 0.5);
  assert.equal(overallCacheHits([]), null);
});

test("the line ends at now, and a pause leaves a gap", () => {
  const now = HISTORY_MS;
  const points = [
    { at: 0, value: 0 },
    { at: 2000, value: 50 },
    { at: now - 2000, value: 100 },
    { at: now, value: 200 }, // off the scale: stays inside
  ];
  assert.deepEqual(linesOf(points, now, 100), ["0.00,100.00 0.67,50.00", "99.33,0.00 100.00,0.00"]);
  assert.deepEqual(linesOf([{ at: 0, value: null }], now, 100), []);
});
