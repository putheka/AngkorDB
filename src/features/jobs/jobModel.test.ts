/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  describeStop,
  ofCompare,
  ofExport,
  ofGenerate,
  ofImport,
  ofSearch,
  ofTool,
  overall,
  titleOf,
} from "./jobModel.ts";

const exporting = {
  state: "running" as const,
  rows: 120_000,
  bytes: 5 * 1024 * 1024,
  estimatedRows: 480_000,
  current: null,
  files: [],
  error: null,
};

test("an export counts in rows, and an estimate never says it is finished", () => {
  const now = ofExport(exporting);
  assert.equal(now.text, "120,000 of about 480,000 rows · 5 MB");
  assert.equal(now.fraction, 0.25);
  assert.equal(ofExport({ ...exporting, rows: 900_000 }).fraction, 0.99);
  const unknown = ofExport({ ...exporting, estimatedRows: null, rows: 1, bytes: 12 });
  assert.deepEqual([unknown.text, unknown.fraction], ["1 row · 12 B", null]);
  const done = ofExport({ ...exporting, state: "done", files: ["/tmp/a.csv"] });
  assert.deepEqual([done.text, done.fraction], ["120,000 rows · 5 MB", 1]);
  assert.deepEqual(done.files, ["/tmp/a.csv"]);
  // A stopped export removed its file.
  assert.deepEqual(ofExport({ ...exporting, state: "cancelled", files: ["/tmp/a.csv"] }).files, []);
});

test("an import says what it left out, and why, in a few lines", () => {
  const status = {
    state: "running" as const,
    rowsRead: 450,
    rowsWritten: 0,
    rowsSkipped: 0,
    bytesRead: 45,
    bytesTotal: 100,
    errors: [],
    moreErrors: false,
    error: null,
    table: "public.orders",
  };
  assert.equal(ofImport(status).text, "450 rows read · 45 % of the file");
  const errors = Array.from({ length: 8 }, (_, i) => ({ at: `line ${i + 1}`, message: "bad" }));
  const done = ofImport({
    ...status,
    state: "done",
    rowsWritten: 1180,
    rowsSkipped: 8,
    errors: errors as never,
  });
  assert.equal(done.text, "1,180 rows written, 8 left out");
  assert.equal(done.notes.length, 6);
  assert.deepEqual([done.notes[0], done.notes[5]], ["line 1: bad", "… and more"]);
});

test("generated rows, a search and a comparison, running and done", () => {
  const rows = { rowsTotal: 500, rowsWritten: 200, table: null, error: null };
  assert.equal(ofGenerate({ ...rows, state: "running" }).text, "200 of 500 rows");
  assert.equal(ofGenerate({ ...rows, state: "done", rowsWritten: 500 }).text, "500 rows added");

  const search = {
    tablesDone: 3,
    tablesTotal: 12,
    current: null,
    tablesSkipped: 0,
    matches: [],
    problems: [],
    error: null,
  };
  assert.equal(ofSearch({ ...search, state: "running" }).fraction, 0.25);
  assert.equal(ofSearch({ ...search, state: "done" }).text, "Nothing found");

  const compare = {
    keyColumns: [],
    columns: [],
    sourceRead: 1000,
    targetRead: 500,
    onlySource: 1,
    onlyTarget: 0,
    changed: 1,
    same: 998,
    differences: [],
    moreDifferences: 0,
    stoppedAt: null,
    error: null,
  };
  const running = ofCompare({ ...compare, state: "running" } as never);
  assert.deepEqual([running.text, running.fraction], ["1,500 rows read", null]);
  assert.equal(ofCompare({ ...compare, state: "done" } as never).text, "2 differences");
});

test("a backup that failed keeps the last lines its program printed", () => {
  const status = {
    state: "failed" as const,
    log: ["1", "2", "3", "4", "5", "6"],
    lines: 6,
    bytes: 2048,
    command: "pg_dump",
    output: "/tmp/shop.dump",
    error: null,
  };
  const failed = ofTool(status, true);
  assert.deepEqual(failed.notes, ["2", "3", "4", "5", "6"]);
  assert.deepEqual(failed.files, []);
  assert.deepEqual(ofTool({ ...status, state: "done" }, true).files, ["/tmp/shop.dump"]);
  // What a restore makes is a database, not a file.
  assert.deepEqual(ofTool({ ...status, state: "done" }, false).files, []);
});

test("the title says what happened, and stopping says what that means", () => {
  const job = { kind: "import" as const, what: "orders.csv into orders" };
  assert.equal(titleOf({ ...job, state: "running" }), "Import orders.csv into orders");
  assert.equal(titleOf({ ...job, state: "done" }), "Imported orders.csv into orders");
  assert.equal(titleOf({ ...job, state: "failed" }), "Could not import orders.csv into orders");
  assert.equal(
    describeStop({ kind: "import", text: "450 rows read" }),
    "Still running, 450 rows read. None of its rows are kept.",
  );
  assert.equal(
    describeStop({ kind: "search", text: "3 of 12 tables" }),
    "Still running, 3 of 12 tables.",
  );
});

test("the ring is the average, or turns when one of them can't tell", () => {
  const running = (fraction: number | null) => ({ state: "running" as const, fraction });
  assert.equal(overall([running(0.2), running(0.6), { state: "failed", fraction: 0 }]), 0.4);
  assert.equal(overall([running(0.2), running(null)]), null);
  assert.equal(overall([{ state: "done", fraction: 1 }]), null);
});
