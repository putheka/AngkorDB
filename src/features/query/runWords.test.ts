/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Blocker, StatementOutcome } from "@/bindings";
import { describeQueryWait, isNews, newsOf, spokenRun } from "./runWords.ts";

const blocker = (extra: Partial<Blocker> = {}): Blocker => ({
  pid: 3902,
  tabId: null,
  user: "app",
  application: "psql",
  state: "idle in transaction",
  transactionSecs: 640,
  ...extra,
});
const words = (blockers: Blocker[], lock: string | null = null) =>
  describeQueryWait({ blockers, lock }, (id) => (id === "query:2" ? "Query 2" : undefined));

test("who holds the lock, and for how long", () => {
  assert.equal(
    words([blocker()], "ShareLock on orders"),
    "Waiting for process 3902 (app, psql), with a transaction open for 10 min. It needs ShareLock on orders.",
  );
  // A role that may not see others gets their number only.
  assert.equal(
    words([blocker({ user: null, application: "", transactionSecs: null })]),
    "Waiting for process 3902.",
  );
  assert.equal(
    words([blocker({ transactionSecs: null }), blocker(), blocker()]),
    "Waiting for process 3902 (app, psql) and 2 others.",
  );
  assert.equal(words([blocker({ pid: 0 })]), "Waiting for a prepared transaction.");
  assert.equal(words([]), "");
});

test("a tab of this window is called by its name", () => {
  assert.equal(
    words([blocker({ tabId: "query:2", transactionSecs: 45 })]),
    "Waiting for your tab “Query 2”, with a transaction open for 45 s.",
  );
  // One of another window has no name here.
  assert.match(words([blocker({ tabId: "query:9" })]), /^Waiting for process 3902/);
});

test("only a long run that nobody is looking at is news", () => {
  assert.equal(isNews(0, 10_000, false), true);
  assert.equal(isNews(0, 9_999, false), false);
  assert.equal(isNews(0, 60_000, true), false);
});

test("the notification says how it ended and how long it took, and nothing else", () => {
  assert.deepEqual(newsOf(false, 12_400), { title: "Query finished", body: "It ran for 12 s." });
  assert.deepEqual(newsOf(true, 185_000), { title: "Query failed", body: "It ran for 3 min." });
});

test("the end of a run is said in one sentence", () => {
  const run = (...outcomes: StatementOutcome[]) =>
    spokenRun({
      durationMs: 12,
      transaction: { state: "idle", lost: false },
      statements: outcomes.map((outcome) => ({
        range: { start: 0, end: 0 },
        durationMs: 12,
        outcome,
        notices: [],
      })),
    });
  const rows: StatementOutcome = { kind: "rows", columns: [], rows: [["1"]], truncated: false };
  assert.equal(run(), "");
  assert.equal(run(rows), "1 row, 12 ms");
  assert.equal(run(rows, rows), "2 statements, 12 ms");
  const error = { message: "relation does not exist" } as Extract<
    StatementOutcome,
    { kind: "error" }
  >["error"];
  assert.equal(
    run(rows, { kind: "error", error, offset: null }),
    "Failed: relation does not exist",
  );
});
