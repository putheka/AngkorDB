/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Notebook, NotebookResult } from "./notebookFile.ts";
import {
  EXPORT_ROWS,
  escapeCell,
  markdownFileName,
  notebookToMarkdown,
} from "./notebookMarkdown.ts";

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
  ranSql: "SELECT id, name FROM users",
  stale: false,
  ...patch,
});

const book = (cells: Notebook["cells"], title = "Report"): Notebook => ({
  title,
  connection: { name: "Prod", database: "shop" },
  cells,
});

test("text as it is, SQL fenced, results as a table", () => {
  const md = notebookToMarkdown(
    book([
      { id: "a", kind: "markdown", text: "Who signed up?\n\n- one\n- two\n" },
      {
        id: "b",
        kind: "sql",
        text: "SELECT id, name FROM users\n\n",
        result: result({ ranSql: "SELECT id, name FROM users\n\n" }),
      },
    ]),
  );
  assert.equal(
    md,
    [
      "# Report",
      "",
      "Who signed up?",
      "",
      "- one",
      "- two",
      "",
      "```sql",
      "SELECT id, name FROM users",
      "```",
      "",
      "| id | name |",
      "| --- | --- |",
      "| 1 | Dara |",
      "| 2 | *NULL* |",
      "",
    ].join("\n"),
  );
  assert.ok(!md.includes("Prod"), "the connection's name is not written into the document");
});

test("values can't format, break the table or become HTML", () => {
  assert.equal(escapeCell("a|b"), "a\\|b");
  assert.equal(escapeCell("line1\nline2\r\nline3"), "line1<br>line2<br>line3");
  assert.equal(escapeCell("<script>alert(1)</script>"), "&lt;script&gt;alert(1)&lt;/script&gt;");
  assert.equal(
    escapeCell("**bold** `code` [x](y) _i_"),
    "\\*\\*bold\\*\\* \\`code\\` \\[x\\](y) \\_i\\_",
  );
  assert.equal(escapeCell("&amp;"), "&amp;amp;");
  assert.equal(escapeCell("back\\slash"), "back\\\\slash");
  assert.equal(escapeCell("a\u0000b\u0007c"), "abc");
  const md = notebookToMarkdown(
    book([
      {
        id: "a",
        kind: "sql",
        text: "SELECT 1",
        result: result({ columns: ["a|b", "<i>"], rows: [["x|y\n| z", "![i](http://e/x.png)"]] }),
      },
    ]),
  );
  const table = md.split("\n").filter((l) => l.startsWith("|"));
  assert.equal(table.length, 3, "a row stays on one line");
  for (const line of table) {
    // Cells only: unescaped pipes are exactly the separators.
    assert.equal(line.replace(/\\\|/g, "").split("|").length, 4, line);
  }
  assert.ok(!md.includes("<i>") && !md.includes("<script"));
});

test("a long result is cut with the number of rows left out", () => {
  const rows = Array.from({ length: EXPORT_ROWS }, (_, i) => [String(i), "x"]);
  const full = notebookToMarkdown(
    book([
      { id: "a", kind: "sql", text: "SELECT 1", result: result({ rows, rowCount: EXPORT_ROWS }) },
    ]),
  );
  assert.ok(!full.includes("more row"));
  const cut = notebookToMarkdown(
    book([
      {
        id: "a",
        kind: "sql",
        text: "SELECT 1",
        result: result({ rows: [...rows, ["x", "y"]], rowCount: 5001, truncated: true }),
      },
    ]),
  );
  assert.equal(cut.split("\n").filter((l) => /^\| \d/.test(l)).length, EXPORT_ROWS);
  assert.match(cut, /\*… 4,901 more rows\*/);
  const one = notebookToMarkdown(
    book([
      {
        id: "a",
        kind: "sql",
        text: "SELECT 1",
        result: result({ rows, rowCount: EXPORT_ROWS + 1 }),
      },
    ]),
  );
  assert.match(one, /\*… 1 more row\*/);
});

test("errors, commands and stale results are said in a line", () => {
  const md = notebookToMarkdown(
    book([
      {
        id: "a",
        kind: "sql",
        text: "SELECT x",
        result: result({ columns: [], rows: [], rowCount: 0, error: 'column "x"\ndoes not exist' }),
      },
      {
        id: "b",
        kind: "sql",
        text: "UPDATE t SET a = 2",
        result: result({
          columns: [],
          rows: [],
          rowCount: 0,
          message: "UPDATE 3",
          ranSql: "UPDATE t SET a = 1",
        }),
      },
    ]),
  );
  assert.match(md, /^> \*\*Error:\*\* column "x" does not exist$/m);
  assert.match(md, /^> UPDATE 3$/m);
  assert.match(md, /^\*This result is from an earlier version of the SQL above\.\*$/m);
});

test("SQL with backticks gets a longer fence, and an open code block in text is closed", () => {
  const md = notebookToMarkdown(
    book([
      { id: "a", kind: "sql", text: "SELECT '```'", result: null },
      { id: "b", kind: "markdown", text: "```\nnever closed" },
      { id: "c", kind: "markdown", text: "```js\nclosed\n```" },
    ]),
  );
  assert.match(md, /^````sql\nSELECT '```'\n````$/m);
  assert.match(md, /```\nnever closed\n```\n/);
  assert.ok(md.endsWith("closed\n```\n"));
});

test("empty cells are left out, a bad title is made safe, and the file name is clean", () => {
  const md = notebookToMarkdown(
    book(
      [
        { id: "a", kind: "markdown", text: "  \n" },
        { id: "b", kind: "sql", text: "", result: null },
      ],
      "Q4\n# Evil",
    ),
  );
  assert.equal(md, "# Q4 \\# Evil\n");
  assert.equal(notebookToMarkdown(book([], "  ")), "# Untitled\n");
  assert.equal(markdownFileName("a/b: c"), "a-b- c.md");
  assert.equal(markdownFileName("   "), "Untitled.md");
});
