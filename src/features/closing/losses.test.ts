/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  byTab,
  defaultChoices,
  dropAll,
  dropLabel,
  mainLabel,
  stepsOf,
  type Loss,
  type LossKind,
} from "./losses.ts";

const loss = (kind: LossKind, tabId: string, canKeep = true): Loss => ({
  id: `${kind}:${tabId}`,
  kind,
  tabId,
  title: tabId,
  detail: "",
  canKeep,
});

const rows = loss("rows", "users");
const structure = loss("structure", "users");
const notebook = loss("notebook", "notes");
const open = loss("transaction", "query 1");
const failed = loss("transaction", "query 2", false);
const diagram = loss("diagram", "public", false);

test("everything that can be saved is, until told otherwise", () => {
  assert.deepEqual(Object.values(defaultChoices([rows, failed, diagram])), [
    "keep",
    "drop",
    "drop",
  ]);
});

test("the losses of a tab are together", () => {
  assert.deepEqual(
    byTab([rows, notebook, structure]).map((g) => [g.tabId, g.losses.length]),
    [
      ["users", 2],
      ["notes", 1],
    ],
  );
});

test("what can be cancelled goes first, what is thrown away last", () => {
  const all = [diagram, structure, rows, failed, open, notebook];
  assert.deepEqual(
    stepsOf(all, defaultChoices(all)).map((s) => [s.loss.id, s.choice]),
    [
      ["notebook:notes", "keep"],
      ["transaction:query 1", "keep"],
      ["transaction:query 2", "drop"],
      ["rows:users", "keep"],
      ["structure:users", "keep"],
      ["diagram:public", "drop"],
    ],
  );
  // Discarded edits wait for the saves, a rollback doesn't: it may hold what they need.
  const mixed = stepsOf([rows, structure, open], {
    [rows.id]: "drop",
    [structure.id]: "keep",
    [open.id]: "drop",
  });
  assert.deepEqual(
    mixed.map((s) => s.loss.kind),
    ["transaction", "structure", "rows"],
  );
});

test("what can't be saved is never said to be", () => {
  assert.equal(stepsOf([diagram], { [diagram.id]: "keep" })[0]?.choice, "drop");
});

test("the button says what it will do", () => {
  const all = [rows, structure, notebook];
  assert.equal(mainLabel(all, defaultChoices(all), "close these tabs"), "Save all and close");
  assert.equal(mainLabel([rows], defaultChoices([rows]), "close this tab"), "Save and close");
  assert.equal(mainLabel([open], defaultChoices([open]), "quit"), "Commit and quit");
  assert.equal(
    mainLabel([failed], defaultChoices([failed]), "disconnect"),
    "Roll back and disconnect",
  );
  const mixed = [...all, diagram];
  assert.equal(mainLabel(mixed, defaultChoices(mixed), "quit"), "Save 3, discard 1 and quit");
  assert.equal(mainLabel(all, dropAll(all), "switch database"), "Discard all and switch");
  assert.equal(mainLabel(all, defaultChoices(all), "leave this connection"), "Save all and leave");
  const job = loss("job", "import", false);
  assert.equal(mainLabel([job], defaultChoices([job]), "quit"), "Stop and quit");
  assert.equal(mainLabel([job, job], defaultChoices([job]), "quit"), "Stop all and quit");
  const busy = [open, job];
  assert.equal(
    mainLabel(busy, defaultChoices(busy), "disconnect"),
    "Commit 1, stop 1 and disconnect",
  );
  assert.equal(dropLabel([open]), "Roll back");
  assert.equal(dropLabel([open, rows]), "Discard all");
});
