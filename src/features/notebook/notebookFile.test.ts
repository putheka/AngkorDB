/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_CELLS,
  MAX_RESULT_CELL,
  MAX_RESULT_COLUMNS,
  MAX_RESULT_ROWS,
  NOTEBOOK_VERSION,
  capResult,
  emptyNotebook,
  isStale,
  parseNotebook,
  sameNotebook,
  serializeNotebook,
  titleFromPath,
  type Notebook,
  type NotebookResult,
} from "./notebookFile.ts";

let n = 0;
const id = () => `c${++n}`;

const result = (patch: Partial<NotebookResult> = {}): NotebookResult => ({
  columns: ["id", "name"],
  rows: [
    ["1", "Dara"],
    ["2", null],
  ],
  rowCount: 2,
  truncated: false,
  ranAt: "2026-12-23T08:00:00.000Z",
  durationMs: 12,
  error: null,
  message: null,
  // Neither of these is in a file: a notebook read back has no SQL kept and is not stale.
  ranSql: null,
  stale: false,
  ...patch,
});

const sample = (): Notebook => ({
  title: "Report",
  connection: { name: "Local dev", database: "angkordb_dev" },
  cells: [
    { id: "a", kind: "markdown", text: "# Users\n\nWho signed up." },
    { id: "b", kind: "sql", text: "SELECT id, name FROM users", result: result() },
    { id: "c", kind: "sql", text: "SELECT 1", result: null },
    {
      id: "d",
      kind: "sql",
      text: "SELECT nope",
      result: result({ columns: [], rows: [], rowCount: 0, error: 'column "nope" does not exist' }),
    },
  ],
});

const withoutIds = (notebook: Notebook) =>
  notebook.cells.map((c) => (c.kind === "markdown" ? { ...c, id: "" } : { ...c, id: "" }));

test("a notebook written and read back is the same notebook", () => {
  const text = serializeNotebook(sample());
  const read = parseNotebook(text, id);
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.notebook.title, "Report");
  assert.deepEqual(read.notebook.connection, { name: "Local dev", database: "angkordb_dev" });
  assert.deepEqual(withoutIds(read.notebook), withoutIds(sample()));
  assert.equal(read.skippedCells, 0);
  assert.equal(read.droppedResults, 0);
  assert.ok(sameNotebook(read.notebook, sample()), "same, ids aside");
  // Ids stay out of the file, and it ends in a newline.
  const cellsInFile: unknown = JSON.parse(text).cells;
  assert.ok(Array.isArray(cellsInFile) && cellsInFile.every((c) => !("id" in c)));
  assert.ok(text.endsWith("\n"));
  assert.equal(JSON.parse(text).version, NOTEBOOK_VERSION);
  // Writing what was read gives the same text.
  assert.equal(serializeNotebook(read.notebook), text);
});

test("a changed cell makes the notebook differ", () => {
  const changed = sample();
  const cell = changed.cells[1];
  assert.ok(cell && cell.kind === "sql");
  if (cell && cell.kind === "sql") cell.text = "SELECT 2";
  assert.ok(!sameNotebook(changed, sample()));
});

test("a file that is not a notebook gets a reason, not a crash", () => {
  const reason = (text: string) => {
    const read = parseNotebook(text, id);
    assert.ok(!read.ok, text);
    return read.ok ? "" : read.error;
  };
  assert.match(reason("{ not json"), /not valid JSON/);
  assert.match(reason(""), /not valid JSON/);
  assert.match(reason("[]"), /not an AngkorDB notebook/);
  assert.match(reason('{"format":"other","version":1,"cells":[]}'), /not an AngkorDB notebook/);
  assert.match(reason('{"format":"angkordb-notebook","cells":[]}'), /version/);
  assert.match(reason('{"format":"angkordb-notebook","version":"1","cells":[]}'), /version/);
  assert.match(reason('{"format":"angkordb-notebook","version":0,"cells":[]}'), /version/);
  assert.match(reason('{"format":"angkordb-notebook","version":1}'), /no list of cells/);
  assert.match(reason('{"format":"angkordb-notebook","version":1,"cells":{}}'), /no list of cells/);
});

test("a newer version is refused and says to update", () => {
  const read = parseNotebook(
    JSON.stringify({ format: "angkordb-notebook", version: NOTEBOOK_VERSION + 1, cells: [] }),
    id,
  );
  assert.ok(!read.ok);
  if (!read.ok) assert.match(read.error, /newer AngkorDB \(notebook format 2\).*Update AngkorDB/);
});

test("damaged cells are left out and counted, the rest is kept", () => {
  const read = parseNotebook(
    JSON.stringify({
      format: "angkordb-notebook",
      version: 1,
      title: "  Mixed  ",
      cells: [
        { kind: "markdown", text: "ok" },
        { kind: "chart", text: "unknown kind" },
        { kind: "sql" },
        "just a string",
        null,
        { kind: "sql", text: 7 },
        { kind: "sql", text: "SELECT 1", result: { columns: "no" } },
        { kind: "sql", text: "SELECT 2", result: result() },
      ],
    }),
    id,
  );
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.notebook.title, "Mixed");
  assert.deepEqual(
    read.notebook.cells.map((c) => c.text),
    ["ok", "SELECT 1", "SELECT 2"],
  );
  assert.equal(read.skippedCells, 5);
  assert.equal(read.droppedResults, 1);
  const bad = read.notebook.cells[1];
  assert.ok(bad && bad.kind === "sql" && bad.result === null);
});

test("results are cut to what a file should hold", () => {
  const big = result({
    columns: Array.from({ length: MAX_RESULT_COLUMNS + 5 }, (_, i) => `c${i}`),
    rows: Array.from({ length: MAX_RESULT_ROWS + 50 }, (_, r) =>
      Array.from({ length: MAX_RESULT_COLUMNS + 5 }, (_, c) =>
        c === 0 ? "x".repeat(MAX_RESULT_CELL + 10) : `${r}`,
      ),
    ),
    rowCount: 5000,
  });
  const kept = capResult(big);
  assert.equal(kept.rows.length, MAX_RESULT_ROWS);
  assert.equal(kept.columns.length, MAX_RESULT_COLUMNS);
  assert.ok(kept.rows.every((row) => row.length === MAX_RESULT_COLUMNS));
  assert.equal(kept.rows[0]?.[0]?.length, MAX_RESULT_CELL);
  assert.equal(kept.rowCount, 5000, "the count of rows the statement gave is kept");
  assert.ok(kept.truncated);
  // A hand-made file with a huge result is cut when it is read.
  const text = JSON.stringify({
    format: "angkordb-notebook",
    version: 1,
    cells: [{ kind: "sql", text: "SELECT 1", result: big }],
  });
  const read = parseNotebook(text, id);
  assert.ok(read.ok);
  if (!read.ok) return;
  const cell = read.notebook.cells[0];
  assert.ok(cell && cell.kind === "sql" && cell.result);
  if (cell && cell.kind === "sql" && cell.result) {
    assert.equal(cell.result.rows.length, MAX_RESULT_ROWS);
    assert.ok(cell.result.truncated);
  }
  // A small result is left alone.
  assert.deepEqual(capResult(result()), result());
});

test("an enormous notebook is cut at the cell limit", () => {
  const cells = Array.from({ length: MAX_CELLS + 3 }, (_, i) => ({
    kind: "markdown",
    text: `${i}`,
  }));
  const read = parseNotebook(
    JSON.stringify({ format: "angkordb-notebook", version: 1, cells }),
    id,
  );
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.notebook.cells.length, MAX_CELLS);
  assert.equal(read.skippedCells, 3);
});

test("a missing title, connection or database is filled in sensibly", () => {
  const read = parseNotebook(
    JSON.stringify({
      format: "angkordb-notebook",
      version: 1,
      connection: { name: "Prod" },
      cells: [],
    }),
    id,
  );
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.notebook.title, "Untitled");
  assert.deepEqual(read.notebook.connection, { name: "Prod", database: null });
  const other = parseNotebook(
    JSON.stringify({ format: "angkordb-notebook", version: 1, connection: "Prod", cells: [] }),
    id,
  );
  assert.ok(other.ok && other.notebook.connection === null);
});

test("a new notebook has one empty SQL cell, and a title comes from the file name", () => {
  const fresh = emptyNotebook();
  assert.equal(fresh.cells.length, 1);
  assert.equal(fresh.cells[0]?.kind, "sql");
  assert.equal(titleFromPath("/Users/me/notes/report.angkordb-notebook"), "report");
  assert.equal(titleFromPath("C:\\notes\\Report.ANGKORDB-NOTEBOOK"), "Report");
  assert.equal(titleFromPath("/x/.angkordb-notebook"), "Untitled");
});

test("a result is stale once the cell's text differs from what was run", () => {
  const cell = (text: string, ranSql: string | null, stale = false): Notebook["cells"][number] => ({
    id: "a",
    kind: "sql",
    text,
    result: result({ ranSql, stale }),
  });
  assert.equal(isStale(cell("SELECT 1", "SELECT 1")), false);
  assert.equal(isStale(cell("SELECT 2", "SELECT 1")), true);
  assert.equal(isStale(cell("SELECT 2", null)), false, "nothing says it changed");
  assert.equal(isStale(cell("SELECT 1", null, true)), true, "the file said so");
  assert.equal(isStale({ id: "a", kind: "sql", text: "SELECT 1", result: null }), false);
  assert.equal(isStale({ id: "a", kind: "markdown", text: "x" }), false);
});

test("a file keeps that a result is stale, never the SQL that was run", () => {
  const secret = "SELECT * FROM users WHERE token = 'hunter2-s3cret'";
  const book: Notebook = {
    title: "T",
    connection: null,
    // Edited since it ran: the secret is gone from the text but was in what ran.
    cells: [
      {
        id: "a",
        kind: "sql",
        text: "SELECT * FROM users WHERE token = $1",
        result: result({ ranSql: secret }),
      },
    ],
  };
  const text = serializeNotebook(book);
  assert.ok(!text.includes("hunter2"), "the SQL that was run is not written");
  assert.ok(!text.includes("ranSql"));
  assert.equal(JSON.parse(text).cells[0].result.stale, true);
  const read = parseNotebook(text, id);
  assert.ok(read.ok && read.notebook.cells[0] && isStale(read.notebook.cells[0]));
  // Writing what was read again says the same.
  assert.ok(read.ok && serializeNotebook(read.notebook) === text);
});

test("SQL that a file carries with a result is ignored", () => {
  const read = parseNotebook(
    JSON.stringify({
      format: "angkordb-notebook",
      version: 1,
      cells: [
        {
          kind: "sql",
          text: "SELECT 2",
          result: { ...result(), ranSql: "SELECT 1", stale: false },
        },
      ],
    }),
    id,
  );
  assert.ok(read.ok);
  if (!read.ok) return;
  const cell = read.notebook.cells[0];
  assert.ok(cell && cell.kind === "sql" && cell.result?.ranSql === null);
  assert.ok(cell && !isStale(cell), "an unknown ranSql can't mark it stale");
});
