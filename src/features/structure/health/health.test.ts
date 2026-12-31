import assert from "node:assert/strict";
import { test } from "node:test";

import type { TableHealth } from "../../../bindings.ts";
import { findHealthProblems, sizeParts } from "./health.ts";

const NOW = Date.UTC(2026, 11, 31);
const DAY = 86_400_000;
const MB = 1024 * 1024;
const fine: TableHealth = {
  liveRows: 10_000,
  deadRows: 0,
  changedSinceAnalyze: 0,
  vacuumedAt: NOW - DAY,
  analyzedAt: NOW - DAY,
  neverAnalyzed: false,
  reads: 5000,
  countingSince: NOW - 30 * DAY,
  canAnalyze: true,
  indexes: [
    { name: "pkey", scans: 0, needed: true },
    { name: "by_note", scans: 0, needed: false },
    { name: "by_day", scans: 12, needed: false },
  ],
};
const indexes = ["pkey", "by_note", "by_day"].map((name) => ({
  name,
  sizeBytes: 2 * MB,
  valid: true,
}));
const ids = (health: Partial<TableHealth>, of = indexes) =>
  findHealthProblems({ ...fine, ...health }, of, NOW).map((p) => p.id);

test("only an index that no rule needs is called unused", () => {
  const [problem, ...rest] = findHealthProblems(fine, indexes, NOW);
  assert.equal(rest.length, 0);
  assert.deepEqual(problem?.fix, { kind: "dropIndex", index: "by_note" });
  assert.match(problem?.text ?? "", /^by_note takes 2 MB and was not used since /);
});

test("an index is not called unused too early, nor for nothing", () => {
  assert.deepEqual(ids({ countingSince: NOW - 2 * DAY }), []); // counted for two days
  assert.deepEqual(ids({ reads: 3 }), []); // nobody reads this table
  const small = indexes.map((i) => ({ ...i, sizeBytes: 16_384 }));
  assert.deepEqual(ids({}, small), []);
  assert.deepEqual(ids({ countingSince: null }), ["unused:by_note"]);
});

test("many unused indexes: the largest ones, and how many more", () => {
  const names = ["a", "b", "c", "d", "e"];
  const problems = findHealthProblems(
    { ...fine, indexes: names.map((name) => ({ name, scans: 0, needed: false })) },
    names.map((name, i) => ({ name, sizeBytes: (i + 1) * MB, valid: true })),
    NOW,
  );
  assert.deepEqual(
    problems.map((p) => p.id),
    ["unused:e", "unused:d", "unused:c", "unused-more"],
  );
  assert.match(problems[3]?.text ?? "", /^2 more large indexes were/);
});

test("statistics that are missing or old", () => {
  const none = { indexes: [] };
  assert.deepEqual(ids({ ...none, neverAnalyzed: true, analyzedAt: null }), ["never-analyzed"]);
  // An empty table needs no statistics.
  assert.deepEqual(ids({ ...none, neverAnalyzed: true, liveRows: 0 }), []);
  assert.deepEqual(ids({ ...none, changedSinceAnalyze: 2500 }), ["stale"]);
  assert.deepEqual(ids({ ...none, changedSinceAnalyze: 1500 }), []);
  assert.deepEqual(ids({ ...none, liveRows: 100, changedSinceAnalyze: 90 }), []);
  const old = {
    ...fine,
    ...none,
    changedSinceAnalyze: 2500,
    analyzedAt: Date.UTC(2026, 10, 21, 12),
  };
  const [stale] = findHealthProblems(old, [], NOW);
  assert.equal(stale?.text, "2.5K rows changed since the last ANALYZE (Nov 21, 2026).");
  const [mine] = findHealthProblems({ ...fine, ...none, neverAnalyzed: true }, [], NOW);
  assert.deepEqual(mine?.fix, { kind: "analyze" });
  const [theirs] = findHealthProblems(
    { ...fine, ...none, neverAnalyzed: true, canAnalyze: false },
    [],
    NOW,
  );
  assert.equal(theirs?.fix, null);
  assert.match(theirs?.text ?? "", /owner/);
});

test("dead rows count when there are many, and many next to the live ones", () => {
  assert.deepEqual(ids({ indexes: [], deadRows: 12_000 }), ["dead"]);
  assert.deepEqual(ids({ indexes: [], deadRows: 9000 }), []);
  assert.deepEqual(ids({ indexes: [], deadRows: 12_000, liveRows: 1_000_000 }), []);
});

test("the parts of the size add up to the whole", () => {
  const parts = sizeParts({ tableBytes: 700, toastBytes: 100, indexBytes: 300 });
  assert.deepEqual(
    parts.map((p) => [p.name, p.bytes, p.share]),
    [
      ["Table", 600, 0.6],
      ["Indexes", 300, 0.3],
      ["Long values (TOAST)", 100, 0.1],
    ],
  );
  assert.deepEqual(sizeParts({ tableBytes: 0, toastBytes: 0, indexBytes: 0 }), []);
});
