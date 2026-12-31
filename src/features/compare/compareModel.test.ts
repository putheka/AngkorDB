/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DataCompareStatus, Difference } from "@/bindings";

import {
  cellText,
  changedCells,
  changeMap,
  columnWidths,
  counts,
  endsOf,
  kindLabel,
  keyCondition,
  notes,
  progressText,
  sentence,
  sidesOf,
  toRequest,
  visible,
} from "./compareModel.ts";

const difference = (
  kind: Difference["kind"],
  key: string[],
  source: (string | null)[] | null,
  target: (string | null)[] | null,
): Difference => ({ kind, key, source, target });

const status = (patch: Partial<DataCompareStatus> = {}): DataCompareStatus => ({
  state: "done",
  keyColumns: ["id"],
  columns: ["name"],
  sourceRead: 1200,
  targetRead: 1188,
  onlySource: 2,
  onlyTarget: 1,
  changed: 3,
  same: 1182,
  differences: [],
  moreDifferences: 0,
  stoppedAt: null,
  error: null,
  ...patch,
});

const ENDS = { source: "Staging", target: "Production" };

test("one sentence says what is different, with the names of both ends", () => {
  assert.equal(sentence(status(), ENDS), "3 rows changed, 2 only in Staging, 1 only in Production");
  assert.equal(
    sentence(status({ changed: 1, onlySource: 0, onlyTarget: 0 }), ENDS),
    "1 row changed",
  );
  assert.equal(
    sentence(status({ changed: 0, onlySource: 1200 }), ENDS),
    "1,200 rows only in Staging, 1 only in Production",
  );
  assert.equal(
    sentence(status({ changed: 0, onlySource: 0, onlyTarget: 0 }), ENDS),
    "No differences",
  );
  assert.equal(kindLabel("onlyTarget", ENDS), "Only in Production");
});

test("the ends are called by what tells them apart", () => {
  const spec = (schema: string, table: string) => ({
    source: { schema: "public", table: "users" },
    target: { connectionId: "c2", connectionName: "", schema, table },
    key: ["id"],
    columns: [],
    where: "",
  });
  assert.deepEqual(endsOf(spec("public", "users"), "Staging", "Production"), ENDS);
  assert.deepEqual(endsOf(spec("public", "users_old"), "Local", "Local"), {
    source: "users",
    target: "users_old",
  });
  assert.deepEqual(endsOf(spec("archive", "users"), "Local", "Local"), {
    source: "public.users",
    target: "archive.users",
  });
});

test("the map marks the side a row is on, and joins neighbors that say the same", () => {
  assert.deepEqual(changeMap([]), []);
  assert.deepEqual(changeMap(["changed", "changed", "onlySource", "onlyTarget"]), [
    { from: 0, to: 0.5, source: true, target: true },
    { from: 0.5, to: 0.75, source: true, target: false },
    { from: 0.75, to: 1, source: false, target: true },
  ]);
  const many = Array.from({ length: 1000 }, (_, i) =>
    Math.floor(i / 5) % 2 === 0 ? ("onlySource" as const) : ("onlyTarget" as const),
  );
  const marks = changeMap(many, 200);
  assert.equal(marks.length, 200);
  assert.equal(marks.at(-1)?.to, 1);
});

test("columns are as wide as what is in them on either side, within limits", () => {
  const rows = [
    difference("changed", ["1"], ["short"], ["a longer value"]),
    difference("onlySource", ["2"], ["x".repeat(90)], null),
  ];
  assert.deepEqual(columnWidths(["id"], ["name"], rows.slice(0, 1)), [6, 14]);
  assert.deepEqual(columnWidths(["id"], ["name"], rows), [6, 36]);
});

test("the filter by group shows only those rows", () => {
  const all = [
    difference("changed", ["1"], ["a"], ["b"]),
    difference("onlySource", ["2"], ["a"], null),
    difference("onlyTarget", ["3"], null, ["a"]),
    difference("changed", ["4"], ["a"], ["c"]),
  ];
  assert.deepEqual(
    visible(all, "changed").map((d) => d.key[0]),
    ["1", "4"],
  );
  assert.deepEqual(
    visible(all, "onlyTarget").map((d) => d.key[0]),
    ["3"],
  );
  assert.equal(visible(all, null).length, 4);
  assert.deepEqual(counts(status()), { onlySource: 2, onlyTarget: 1, changed: 3, same: 1182 });
});

test("only the cells that differ are marked, and NULL is not an empty string", () => {
  const changed = difference("changed", ["1"], ["a", null, "", "x"], ["a", "", "", "y"]);
  assert.deepEqual(changedCells(changed, 4), [false, true, false, true]);
  // A row on one side only has nothing to mark, and a missing value counts as NULL.
  assert.deepEqual(changedCells(difference("onlySource", ["2"], ["a"], null), 1), [false]);
  assert.deepEqual(changedCells(difference("changed", ["3"], null, null), 2), [false, false]);
  assert.deepEqual(cellText(null), { text: "NULL", empty: true });
  assert.deepEqual(cellText(""), { text: "(empty)", empty: true });
  assert.deepEqual(cellText("a"), { text: "a", empty: false });
});

test("a row is opened by its key, on the sides it exists on", () => {
  const d = difference("changed", ["7", "b"], ["x"], ["y"]);
  assert.deepEqual(keyCondition(["a", "b"], d), [
    { column: "a", value: "7" },
    { column: "b", value: "b" },
  ]);
  assert.equal(keyCondition(["a"], d), null);
  assert.equal(keyCondition([], d), null);
  assert.deepEqual(sidesOf("onlySource"), { source: true, target: false });
  assert.deepEqual(sidesOf("onlyTarget"), { source: false, target: true });
  assert.deepEqual(sidesOf("changed"), { source: true, target: true });
});

test("the request carries the spec and keeps at most a thousand differences", () => {
  const request = toRequest({
    source: { schema: "public", table: "users" },
    target: { connectionId: "c2", connectionName: "Prod", schema: "archive", table: "users" },
    key: ["id"],
    columns: ["name", "email"],
    where: "id > 3",
  });
  assert.deepEqual(request.source, { schema: "public", table: "users" });
  assert.deepEqual(request.target, { connectionId: "c2", schema: "archive", table: "users" });
  assert.deepEqual(
    [request.key, request.columns, request.filter],
    [["id"], ["name", "email"], "id > 3"],
  );
  assert.equal(request.maxDifferences, 1000);
});

test("the progress line and the notes say what the list leaves out", () => {
  assert.equal(
    progressText(status({ state: "running" }), ENDS),
    "Comparing… 1,200 rows read in Staging, 1,188 in Production",
  );
  assert.match(progressText(status({ state: "cancelled" }), ENDS), /^Stopped: /);
  assert.deepEqual(notes(status(), 6), []);
  const both = notes(status({ stoppedAt: 1_000_000, moreDifferences: 4_000 }), 1000);
  assert.equal(both.length, 2);
  assert.match(both[0] ?? "", /1,000,000 rows per table/);
  assert.match(both[1] ?? "", /first 1,000 differences; 4,000 more/);
});
