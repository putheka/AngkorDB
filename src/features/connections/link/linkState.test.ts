import assert from "node:assert/strict";
import { test } from "node:test";

import {
  afterLook,
  describeLink,
  LINK_OK,
  pauseBeforeNext,
  PAUSES_MS,
  sleptThrough,
  WATCH_MS,
} from "./linkState.ts";

test("the pauses grow, and then it stops", () => {
  let link = LINK_OK;
  const pauses: (number | null)[] = [];
  for (let i = 0; i <= PAUSES_MS.length; i++) {
    link = afterLook(link, "refused");
    pauses.push(pauseBeforeNext(link));
  }
  assert.deepEqual(pauses, [...PAUSES_MS, null]);
  assert.ok(PAUSES_MS.every((ms, i) => i === 0 || ms > (PAUSES_MS[i - 1] ?? 0)));
});

test("one answer and all is well again", () => {
  const lost = afterLook(afterLook(LINK_OK, "refused"), "timed out");
  assert.deepEqual(lost, { state: "lost", tries: 2, reason: "timed out" });
  const back = afterLook(lost, null);
  assert.equal(back, LINK_OK);
  assert.equal(pauseBeforeNext(back), WATCH_MS);
});

test("a late timer is a sleep, a slightly late one is not", () => {
  assert.equal(sleptThrough(1000, 3000), false);
  assert.equal(sleptThrough(1000, 60_000), true);
});

test("the bar says what happens next", () => {
  const once = afterLook(LINK_OK, "refused");
  assert.equal(describeLink(once, true, 0), "Trying to reconnect…");
  assert.equal(describeLink(once, false, 0), "Trying again in 1 s.");
  const done = { state: "lost" as const, tries: PAUSES_MS.length + 1, reason: "refused" };
  assert.equal(describeLink(done, false, 0), "Stopped after 7 tries.");
});
