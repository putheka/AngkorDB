/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { HistoryEntry } from "../../../bindings.ts";
import { dayLabel, historyLines, rowsText } from "./historyDays.ts";

const at = (year: number, month: number, day: number, hour = 12) =>
  new Date(year, month - 1, day, hour).getTime();

test("days are named the way people say them", () => {
  const now = at(2026, 12, 30, 0);
  assert.equal(dayLabel(at(2026, 12, 30, 0), now), "Today");
  // Ten minutes before midnight is yesterday, however short ago.
  assert.equal(dayLabel(now - 600_000, now), "Yesterday");
  assert.equal(dayLabel(at(2026, 12, 28), now), "Monday, December 28");
  assert.equal(dayLabel(at(2025, 12, 30), now), "Tuesday, December 30, 2025");
  assert.equal(dayLabel(now + 5000, now), "Today", "a clock that is a little ahead");
});

test("each day has one heading, above its entries", () => {
  const entry = (id: number, ranAt: number): HistoryEntry => ({
    id,
    connectionId: "1",
    sql: "SELECT 1",
    ranAt,
    durationMs: 1,
    ok: true,
    times: 1,
    rows: null,
    moreRows: false,
    changes: false,
  });
  const lines = historyLines(
    [
      entry(4, at(2026, 12, 30, 9)),
      entry(3, at(2026, 12, 30, 8)),
      entry(2, at(2026, 12, 29)),
      entry(1, at(2026, 12, 25)),
    ],
    at(2026, 12, 30),
  );
  assert.deepEqual(
    lines.map((l) => (l.kind === "day" ? l.label : l.entry.id)),
    ["Today", 4, 3, "Yesterday", 2, "Friday, December 25", 1],
  );
});

test("rows are only told when the statement is about rows", () => {
  const text = (rows: number | null, moreRows = false, changes = false) =>
    rowsText({ rows, moreRows, changes });
  assert.equal(text(null, false, true), "");
  assert.equal(text(1), "1 row");
  assert.equal(text(0), "0 rows");
  assert.equal(text(10_000, true), "10,000+ rows");
  assert.equal(text(205, false, true), "205 rows changed");
});
