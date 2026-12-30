/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { StatementResult } from "../../bindings.ts";
import { messageCount, pickTab, resultsOf, resultTitles, sameTab } from "./resultTabs.ts";

const range = { start: 0, end: 1 };
const rows = (n: number): StatementResult => ({
  range,
  durationMs: 1,
  notices: [],
  outcome: {
    kind: "rows",
    columns: [],
    rows: Array.from({ length: n }, () => []),
    truncated: false,
  },
});
const command: StatementResult = {
  range,
  durationMs: 1,
  notices: [],
  outcome: { kind: "command", command: "UPDATE", affected: 3 },
};
const failure: StatementResult = {
  range,
  durationMs: 1,
  notices: [],
  outcome: {
    kind: "error",
    offset: null,
    error: {
      code: "POSTGRES",
      message: "boom",
      pgCode: null,
      detail: null,
      hint: null,
      position: null,
      place: null,
    },
  },
};
const noticed: StatementResult = {
  ...command,
  notices: [{ severity: "NOTICE", message: "hi", detail: null, hint: null, code: "00000" }],
};

test("three selects and an update: three result tabs numbered 1 to 3, and messages (the done-when)", () => {
  const run = [rows(2), rows(0), rows(5), command];
  assert.deepEqual(resultsOf(run), [
    { index: 0, rows: 2 },
    { index: 1, rows: 0 },
    { index: 2, rows: 5 },
  ]);
  // The last grid is shown; Messages has the update.
  assert.deepEqual(pickTab(run), { kind: "result", index: 2 });
});

test("a script with no rows, or one that failed, opens on Messages", () => {
  assert.deepEqual(pickTab([command, command]), { kind: "messages" });
  assert.deepEqual(pickTab([rows(1), failure]), { kind: "messages" });
  assert.deepEqual(pickTab([]), { kind: "messages" });
});

test("the badge counts notices and errors, not plain statements", () => {
  assert.equal(messageCount([rows(1), command]), 0);
  assert.equal(messageCount([noticed, noticed, failure]), 3);
});

test("tabs compare by kind and identity", () => {
  assert.ok(sameTab({ kind: "messages" }, { kind: "messages" }));
  assert.ok(sameTab({ kind: "result", index: 1 }, { kind: "result", index: 1 }));
  assert.ok(!sameTab({ kind: "result", index: 1 }, { kind: "result", index: 2 }));
  assert.ok(!sameTab({ kind: "pinned", id: 1 }, { kind: "result", index: 1 }));
  assert.ok(sameTab({ kind: "pinned", id: 7 }, { kind: "pinned", id: 7 }));
  assert.ok(sameTab({ kind: "plan" }, { kind: "plan" }));
  assert.ok(!sameTab({ kind: "plan" }, { kind: "messages" }));
});

test("the tabs of a run are called by what each statement gave", () => {
  const sql = "-- Late\nselect 1; select * from users; update t set a = 1; select * from users;";
  const at = (text: string, from = 0) => {
    const start = sql.indexOf(text, from);
    return { start, end: start + text.length };
  };
  const statements: StatementResult[] = [
    { ...rows(1), range: at("select 1;") },
    { ...rows(2), range: at("select * from users;") },
    { ...command, range: at("update t set a = 1;") },
    { ...rows(2), range: at("select * from users;", 40) },
  ];
  assert.deepEqual(resultTitles(sql, statements), ["Late", "users", "users 2"]);
});
