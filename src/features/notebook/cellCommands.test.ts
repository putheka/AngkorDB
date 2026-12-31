/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { COMMANDS } from "../shortcuts/commands.ts";
import { CELL_COMMANDS, canDo, cellEntries } from "./cellCommands.ts";
import type { NotebookCell } from "./notebookFile.ts";

const sql: NotebookCell = { id: "a", kind: "sql", text: "SELECT 1", result: null };
const text: NotebookCell = { id: "b", kind: "markdown", text: "Hello" };

test("everything a cell can do is in its menu and is a command for the keys and ⌘K", () => {
  const inMenu = cellEntries(sql, 1, 3, false).flat();
  assert.deepEqual(inMenu.map((e) => e.id).sort(), [...CELL_COMMANDS].sort());
  assert.ok(inMenu.every((e) => !e.disabled));
  for (const id of CELL_COMMANDS) {
    const command = COMMANDS.find((c) => c.id === id);
    assert.ok(command && command.scope === "notebook" && !command.hidden, id);
  }
});

test("text can't be run, and nothing runs while something does", () => {
  const ofText = cellEntries(text, 0, 3, false);
  assert.equal(canDo(ofText, "notebook.runCell"), false);
  assert.equal(canDo(ofText, "notebook.turnInto"), true);
  assert.equal(canDo(cellEntries(sql, 0, 3, true), "notebook.runCell"), false);
  assert.equal(canDo(cellEntries({ ...sql, text: " " }, 0, 3, false), "notebook.runCell"), false);
});

test("the first cell can't go up, nor the last one down", () => {
  assert.equal(canDo(cellEntries(sql, 0, 2, false), "notebook.cellUp"), false);
  assert.equal(canDo(cellEntries(sql, 0, 2, false), "notebook.cellDown"), true);
  assert.equal(canDo(cellEntries(sql, 1, 2, false), "notebook.cellDown"), false);
});
