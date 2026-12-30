/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Backend } from "../../bindings.ts";
import { arrange, type Entry } from "./arrange.ts";

function backend(pid: number, extra: Partial<Backend> = {}): Backend {
  return {
    pid,
    database: "shop",
    user: "app",
    application: "psql",
    client: null,
    state: "active",
    waitEventType: null,
    waitEvent: null,
    stateSecs: 1,
    transactionSecs: 1,
    query: "SELECT 1",
    blockedBy: [],
    lockWait: null,
    isSelf: false,
    ...extra,
  };
}

const all = { hideIdle: false, text: "" };
const pids = (entries: Entry[]) => entries.map((e) => e.backend.pid);
const drawn = (entries: Entry[]) =>
  entries.map((e) => `${"  ".repeat(e.depth)}${e.backend.pid}${e.gone ? " gone" : ""}`);

const chain = [
  backend(5, { stateSecs: 500 }),
  backend(3, { blockedBy: [2], stateSecs: 10 }),
  backend(2, { blockedBy: [1], stateSecs: 20 }),
  backend(1, { state: "idle in transaction" }),
];

test("in a chain of three the one to stop is on top, the others under it", () => {
  const entries = arrange(chain, all, [], false);
  assert.deepEqual(drawn(entries), ["1", "  2", "    3", "5"]);
  assert.deepEqual(
    entries.map((e) => e.blocks),
    [2, 1, 0, 0],
  );
});

test("a refresh changes the numbers, not the order", () => {
  const first = arrange([backend(1, { stateSecs: 9 }), backend(2)], all, [], false);
  assert.deepEqual(pids(first), [1, 2]);
  // 1 started a new query, 3 is new and runs longest: on a fresh sort 1 would go last.
  const rows = [backend(1, { stateSecs: 0 }), backend(2), backend(3, { stateSecs: 99 })];
  assert.deepEqual(pids(arrange(rows, all, first, false)), [1, 2, 3]);
  assert.deepEqual(pids(arrange(rows, all, [], false)), [3, 2, 1]);
});

test("under the pointer nothing moves: the finished stay, the new go last", () => {
  const before = arrange([backend(1), backend(2), backend(4)], all, [], false);
  assert.deepEqual(pids(before), [1, 2, 4]);
  const rows = [backend(2, { blockedBy: [4] }), backend(4), backend(3)];
  const held = arrange(rows, all, before, true);
  assert.deepEqual(drawn(held), ["1 gone", "2", "4", "3"]);
  assert.equal(held[2]?.blocks, 1);
  // Still so at the next refresh, and tidy once the pointer has left.
  assert.deepEqual(drawn(arrange(rows, all, held, true)), ["1 gone", "2", "4", "3"]);
  assert.deepEqual(drawn(arrange(rows, all, held, false)), ["4", "  2", "3"]);
});

test("under the pointer a row stays when the filter would drop it", () => {
  const filter = { hideIdle: true, text: "" };
  const before = arrange([backend(1), backend(2)], filter, [], false);
  const rows = [backend(1, { state: "idle" }), backend(2)];
  assert.deepEqual(pids(arrange(rows, filter, before, true)), [1, 2]);
  assert.deepEqual(pids(arrange(rows, filter, before, false)), [2]);
});

test("a filter that leaves out a blocker closes the gap", () => {
  const entries = arrange(chain, { hideIdle: false, text: "3" }, [], false);
  assert.deepEqual(drawn(entries), ["3"]);
});

test("a deadlock loop and an unknown blocker are still in the list", () => {
  const rows = [
    backend(1, { blockedBy: [2] }),
    backend(2, { blockedBy: [1] }),
    backend(3, { blockedBy: [99] }),
  ];
  assert.deepEqual(pids(arrange(rows, all, [], false)), [1, 2, 3]);
});
