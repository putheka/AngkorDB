/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CellValue } from "../editing/changes.ts";
import type { EditorKind } from "../editing/editorKind.ts";
import { formatRows, quoteIdent, sqlLiteral, type CopyColumn, type CopyRow } from "./formats.ts";
import {
  detectDelimiter,
  isHeader,
  mapByName,
  mapByPosition,
  parseDelimited,
  planPaste,
  readLines,
  remap,
  type PasteColumn,
} from "./parse.ts";

const v = (text: string): CellValue => ({ kind: "value", text });
const NULL: CellValue = { kind: "null" };
const DEFAULT: CellValue = { kind: "default" };
const table = { schema: "public", name: "users" };

const columns: CopyColumn[] = [
  { name: "id", kind: "integer" },
  { name: "name", kind: "text" },
  { name: "balance", kind: "decimal" },
  { name: "is_admin", kind: "bool" },
  { name: "profile", kind: "json" },
];
const rows: CopyRow[] = [
  {
    cells: [v("1"), v('Dara, "the" Sok'), v("1234.567891"), v("true"), v('{"a":[1,2]}')],
    key: [{ column: "id", kind: "integer", value: "1" }],
  },
  {
    cells: [v("9007199254740993"), v("សុភា 🙏\nline two\ttab"), NULL, v("false"), NULL],
    key: [{ column: "id", kind: "integer", value: "9007199254740993" }],
  },
  { cells: [DEFAULT, v(""), v("0"), NULL, v("[]")], key: null },
];

test("TSV: NULL is empty, awkward values are quoted", () => {
  const { text } = formatRows("tsv", columns, rows, table);
  assert.equal(
    text,
    [
      '1\t"Dara, ""the"" Sok"\t1234.567891\ttrue\t"{""a"":[1,2]}"',
      '9007199254740993\t"សុភា 🙏\nline two\ttab"\t\tfalse\t',
      "\t\t0\t\t[]",
    ].join("\n"),
  );
});

test("CSV: header row, NULL is nothing, an empty string is two quotes", () => {
  const { text } = formatRows("csv", columns, rows, table);
  assert.equal(
    text,
    [
      "id,name,balance,is_admin,profile",
      '1,"Dara, ""the"" Sok",1234.567891,true,"{""a"":[1,2]}"',
      '9007199254740993,"សុភា 🙏\nline two\ttab",,false,',
      ',"",0,,[]',
    ].join("\n"),
  );
});

test("JSON: numbers stay exact, json columns are embedded, NULL is null", () => {
  const { text } = formatRows("json", columns, rows, table);
  assert.equal(
    text,
    [
      "[",
      '  {"id": 1, "name": "Dara, \\"the\\" Sok", "balance": 1234.567891, "is_admin": true, "profile": {"a": [1, 2]}},',
      '  {"id": 9007199254740993, "name": "សុភា 🙏\\nline two\\ttab", "balance": null, "is_admin": false, "profile": null},',
      '  {"id": null, "name": "", "balance": 0, "is_admin": null, "profile": []}',
      "]",
    ].join("\n"),
  );
  assert.equal(JSON.parse(text).length, 3);
  assert.equal(formatRows("json", columns, [], table).text, "[]");
});

test("Markdown: pipes and line breaks are escaped", () => {
  const { text } = formatRows(
    "markdown",
    [
      { name: "a|b", kind: "text" },
      { name: "n", kind: "integer" },
    ],
    [{ cells: [v("x|y\nz"), NULL], key: null }],
    table,
  );
  assert.equal(text, "| a\\|b | n |\n| --- | --- |\n| x\\|y<br>z | NULL |");
});

test("INSERT: bare numbers and booleans, quoted text, DEFAULT and NULL", () => {
  const { text } = formatRows("insert", columns, rows, table);
  const head = `INSERT INTO "public"."users" ("id", "name", "balance", "is_admin", "profile") VALUES`;
  // The second row has a line break inside its text, which stays inside the string literal.
  assert.equal(
    text,
    [
      `${head} (1, 'Dara, "the" Sok', 1234.567891, true, '{"a":[1,2]}');`,
      `${head} (9007199254740993, 'សុភា 🙏\nline two\ttab', NULL, false, NULL);`,
      `${head} (DEFAULT, '', 0, NULL, '[]');`,
    ].join("\n"),
  );
});

test("UPDATE: SET the other columns, WHERE the key; rows without a key are skipped", () => {
  const { text, skipped } = formatRows("update", columns, rows, table);
  assert.equal(skipped, 1);
  assert.equal(
    text,
    [
      `UPDATE "public"."users" SET "name" = 'Dara, "the" Sok', "balance" = 1234.567891, "is_admin" = true, "profile" = '{"a":[1,2]}' WHERE "id" = 1;`,
      `UPDATE "public"."users" SET "name" = 'សុភា 🙏\nline two\ttab', "balance" = NULL, "is_admin" = false, "profile" = NULL WHERE "id" = 9007199254740993;`,
    ].join("\n"),
  );
  // Nothing but the key selected: nothing to set.
  const onlyKey = formatRows("update", [columns[0] as CopyColumn], rows, table);
  assert.equal(onlyKey.text, "");
  assert.equal(onlyKey.skipped, 3);
});

test("SQL literals escape quotes and never trust a number-looking string in a text column", () => {
  assert.equal(sqlLiteral(v("it's"), "text"), "'it''s'");
  assert.equal(sqlLiteral(v("1; DROP TABLE x"), "integer"), "'1; DROP TABLE x'");
  assert.equal(sqlLiteral(v("42"), "text"), "'42'");
  assert.equal(sqlLiteral(v("NaN"), "decimal"), "'NaN'");
  assert.equal(quoteIdent('we"ird'), '"we""ird"');
});

test("CSV round trip keeps text, NULL and empty strings apart", () => {
  const { text } = formatRows("csv", columns, rows, table);
  const parsed = parseDelimited(text, detectDelimiter(text));
  // Rows and fields are where they were.
  assert.equal(parsed.length, 4);
  assert.deepEqual(
    parsed[2]?.map((f) => [f.text, f.quoted]),
    [
      ["9007199254740993", false],
      ["សុភា 🙏\nline two\ttab", true],
      ["", false], // NULL
      ["false", false],
      ["", false],
    ],
  );
  assert.deepEqual(parsed[3]?.[1], { text: "", quoted: true }); // the empty string
  assert.deepEqual(parsed[1]?.[1], { text: 'Dara, "the" Sok', quoted: true });
});

test("TSV round trip keeps the values (Excel quoting)", () => {
  const { text } = formatRows("tsv", columns, rows, table);
  const parsed = parseDelimited(text, detectDelimiter(text));
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0]?.[1]?.text, 'Dara, "the" Sok');
  assert.equal(parsed[1]?.[1]?.text, "សុភា 🙏\nline two\ttab");
  assert.equal(parsed[1]?.[0]?.text, "9007199254740993");
});

test("parsing: CRLF, trailing newline, blank lines, quotes", () => {
  assert.deepEqual(
    parseDelimited('a\tb\r\n\r\n"c\td"\te\n', "\t").map((r) => r.map((f) => f.text)),
    [
      ["a", "b"],
      ["c\td", "e"],
    ],
  );
  assert.deepEqual(parseDelimited("", ","), []);
  assert.deepEqual(parseDelimited("\n\n", ","), []);
  // A lone empty-string field is a row; a lone empty line is not.
  assert.deepEqual(
    parseDelimited('""\n', ",").map((r) => r.map((f) => f.text)),
    [[""]],
  );
  assert.equal(detectDelimiter("a,b"), ",");
  assert.equal(detectDelimiter("a\tb,c"), "\t");
  // A tab inside a quoted value on a later row does not turn a CSV into a TSV.
  assert.equal(detectDelimiter('a,b\n"x\ty",z'), ",");
  assert.equal(detectDelimiter('"a,b"\tc'), "\t");
  assert.equal(detectDelimiter("one line"), "\t");
});

const pasteColumns: PasteColumn[] = [
  { ...column("id", "integer", 20, "bigint"), writable: false, hasDefault: true, nullable: false },
  column("code", "text", 25, "text"),
  { ...column("qty", "integer", 23, "integer"), hasDefault: true, nullable: false },
  column("note", "text", 25, "text"),
];
function column(name: string, kind: EditorKind, typeOid: number, typeName: string): PasteColumn {
  return { name, kind, typeOid, typeName, writable: true, hasDefault: false, nullable: true };
}
const lines = (text: string) => {
  const read = readLines(text);
  assert.ok(typeof read !== "string", String(read));
  return read;
};
const texts = (fields: string[]) => fields.map((text) => ({ text, quoted: false }));

test("paste: fields go to the columns by position, a generated one takes none", () => {
  const body = lines("7\tA1\t5\thello\n8\tB2\t\t\n");
  const mapping = mapByPosition(4, pasteColumns);
  assert.deepEqual(mapping, [null, "code", "qty", "note"]);
  // An empty cell of a new row means DEFAULT where there is one, else NULL.
  assert.deepEqual(planPaste(body, mapping, pasteColumns, "new"), {
    rows: [
      { code: v("A1"), qty: v("5"), note: v("hello") },
      { code: v("B2"), qty: DEFAULT, note: NULL },
    ],
    problems: [],
  });
  assert.deepEqual(mapByPosition(3, pasteColumns, 2), ["qty", "note", null]);
});

test("paste over the table: an empty cell empties, unless the column needs a value", () => {
  const plan = planPaste(lines("X\t\n\t4"), ["code", "qty"], pasteColumns, "over");
  assert.deepEqual(plan.rows, [
    { code: v("X"), qty: NULL },
    { code: NULL, qty: v("4") },
  ]);
  assert.deepEqual(plan.problems, [
    { row: 0, field: 1, column: "qty", message: "It can't be NULL." },
  ]);
});

test("paste: a line of column names is seen, also with other columns among them", () => {
  assert.ok(isHeader(texts(["QTY", "code"]), pasteColumns));
  assert.ok(isHeader(texts(["Code"]), pasteColumns));
  assert.ok(isHeader(texts(["code", "Qty", "Price", "Color"]), pasteColumns));
  assert.ok(!isHeader(texts(["code", "Price", "Color"]), pasteColumns));
  assert.ok(!isHeader(texts(["A1", "5"]), pasteColumns));
  assert.deepEqual(mapByName(texts(["Price", " QTY ", "code", "Code", "id"]), pasteColumns), [
    null,
    "qty",
    "code",
    null, // taken
    null, // made by the database
  ]);
  const dated = [column("created_at", "timestamp", 1114, "timestamp")];
  assert.deepEqual(mapByName(texts(["Created At"]), dated), ["created_at"]);
});

test("paste: a quoted empty is an empty string, short lines leave the rest alone", () => {
  const body = lines('1,"",2,n,extra1,extra2\n9,Z');
  const plan = planPaste(body, mapByPosition(6, pasteColumns), pasteColumns, "new");
  assert.deepEqual(plan.rows, [{ code: v(""), qty: v("2"), note: v("n") }, { code: v("Z") }]);
  assert.deepEqual(plan.problems, []);
});

test("paste: values that don't fit are named, and kept to be put right", () => {
  const body = lines("1,A,2,x\n2,B,not a number,y");
  const plan = planPaste(body, mapByPosition(4, pasteColumns), pasteColumns, "new");
  assert.equal(plan.problems.length, 1);
  assert.deepEqual([plan.problems[0]?.row, plan.problems[0]?.column], [1, "qty"]);
  assert.deepEqual(plan.rows[1]?.["qty"], v("not a number"));
});

test("paste: a column is given to one field only", () => {
  assert.deepEqual(remap(["code", "qty", null], 2, "code"), [null, "qty", "code"]);
  assert.deepEqual(remap(["code", null, null], 0, null), [null, null, null]);
});

test("paste with nothing to paste, or too much", () => {
  assert.equal(typeof readLines(""), "string");
  assert.equal(typeof readLines("   \n\n"), "string");
  assert.match(String(readLines("a\n".repeat(10_001))), /10,001 rows/);
});

test("a copy of rows pastes back as the same values (round trip)", () => {
  const kinds: Record<string, EditorKind> = {
    id: "integer",
    code: "text",
    qty: "integer",
    note: "text",
  };
  const copied: CopyRow[] = [
    { cells: [v("1"), v("a,b"), v("5"), v('say "hi"\nthere')], key: null },
    { cells: [v("2"), v("c"), v("6"), v("")], key: null },
  ];
  const cols: CopyColumn[] = Object.entries(kinds).map(([name, kind]) => ({ name, kind }));
  const { text } = formatRows("csv", cols, copied, table);
  const [header = [], ...body] = lines(text);
  assert.ok(isHeader(header, pasteColumns));
  const plan = planPaste(body, mapByName(header, pasteColumns), pasteColumns, "new");
  assert.deepEqual(plan.rows, [
    { code: v("a,b"), qty: v("5"), note: v('say "hi"\nthere') },
    { code: v("c"), qty: v("6"), note: v("") },
  ]);
});
