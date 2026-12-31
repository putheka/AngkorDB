/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addCell,
  moveCell,
  placeCell,
  removeCell,
  restoreCell,
  setCellKind,
  setCellResult,
  setCellText,
  setTitle,
} from "./notebookEdit.ts";
import { MAX_CELLS, type Notebook, type NotebookResult } from "./notebookFile.ts";

const book = (): Notebook => ({
  title: "T",
  connection: null,
  cells: [
    { id: "a", kind: "markdown", text: "one" },
    { id: "b", kind: "sql", text: "SELECT 1", result: null },
    { id: "c", kind: "sql", text: "SELECT 2", result: null },
  ],
});
const ids = (n: Notebook) => n.cells.map((c) => c.id).join("");
const result: NotebookResult = {
  columns: ["x"],
  rows: [["1"]],
  rowCount: 1,
  truncated: false,
  ranAt: "2026-12-23T08:00:00.000Z",
  durationMs: 1,
  error: null,
  message: null,
  ranSql: null,
  stale: false,
};

test("a removed cell comes back where it was, once", () => {
  const before = book();
  const cell = before.cells[1];
  assert.ok(cell);
  const back = restoreCell(removeCell(before, "b"), cell, 1);
  assert.deepEqual(back, before);
  assert.equal(restoreCell(back, cell, 1), back);
  // Others went in the meantime: it comes last.
  const alone = removeCell(removeCell(removeCell(before, "a"), "b"), "c");
  assert.equal(ids(restoreCell(alone, cell, 1)), "b");
});

test("a cell is added after another, or at the end", () => {
  const after = addCell(book(), "sql", "a");
  assert.equal(after.notebook.cells.length, 4);
  assert.equal(after.notebook.cells[1]?.id, after.id);
  assert.equal(after.notebook.cells[1]?.kind, "sql");
  const end = addCell(book(), "markdown", null);
  assert.equal(end.notebook.cells[3]?.id, end.id);
  assert.equal(end.notebook.cells[3]?.kind, "markdown");
  const missing = addCell(book(), "sql", "zzz");
  assert.equal(missing.notebook.cells[3]?.id, missing.id, "an unknown cell means the end");
  // The original is untouched.
  assert.equal(book().cells.length, 3);
});

test("a full notebook takes no more cells", () => {
  let n = book();
  while (n.cells.length < MAX_CELLS) n = addCell(n, "sql", null).notebook;
  const full = addCell(n, "sql", null);
  assert.equal(full.id, null);
  assert.equal(full.notebook, n);
});

test("cells move one place and stop at the ends", () => {
  assert.equal(ids(moveCell(book(), "b", -1)), "bac");
  assert.equal(ids(moveCell(book(), "b", 1)), "acb");
  const same = book();
  assert.equal(moveCell(same, "a", -1), same);
  assert.equal(moveCell(same, "c", 1), same);
  assert.equal(moveCell(same, "zzz", 1), same);
});

test("a cell goes to any place", () => {
  assert.equal(ids(placeCell(book(), "a", 2)), "bca");
  assert.equal(ids(placeCell(book(), "c", 0)), "cab");
  const same = book();
  assert.equal(placeCell(same, "b", 1), same);
  assert.equal(placeCell(same, "b", 3), same);
});

test("a cell is removed, and an unknown one changes nothing", () => {
  assert.equal(ids(removeCell(book(), "b")), "ac");
  const same = book();
  assert.equal(removeCell(same, "zzz"), same);
});

test("text changes keep the result; a change of kind drops it", () => {
  let n = setCellResult(book(), "b", result);
  n = setCellText(n, "b", "SELECT 3");
  const cell = n.cells[1];
  assert.ok(cell && cell.kind === "sql" && cell.text === "SELECT 3" && cell.result === result);
  const md = setCellKind(n, "b", "markdown");
  assert.deepEqual(md.cells[1], { id: "b", kind: "markdown", text: "SELECT 3" });
  const back = setCellKind(md, "b", "sql");
  assert.deepEqual(back.cells[1], { id: "b", kind: "sql", text: "SELECT 3", result: null });
  assert.equal(setCellKind(n, "b", "sql"), n);
  const same = book();
  assert.equal(setCellText(same, "b", "SELECT 1"), same, "the same text is the same notebook");
});

test("a result goes only on a SQL cell", () => {
  const same = book();
  assert.equal(setCellResult(same, "a", result), same);
  assert.equal(setCellResult(same, "zzz", result), same);
  const set = setCellResult(same, "c", result);
  assert.equal(set.cells[2]?.kind === "sql" && set.cells[2].result, result);
  const cleared = setCellResult(set, "c", null);
  assert.equal(cleared.cells[2]?.kind === "sql" && cleared.cells[2].result, null);
});

test("a title is trimmed and never empty", () => {
  assert.equal(setTitle(book(), "  New  ").title, "New");
  const same = book();
  assert.equal(setTitle(same, "   "), same);
  assert.equal(setTitle(same, "T"), same);
});
