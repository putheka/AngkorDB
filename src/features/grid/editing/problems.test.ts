/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CellValue } from "../../../bindings.ts";
import { EMPTY_CHANGES, addNewRow, setCell, setNewCell, toggleDeleted } from "./changes.ts";
import { checkValue } from "./checkValue.ts";
import type { EditorKind } from "./editorKind.ts";
import { findProblems, refusalText, refusedCells } from "./problems.ts";

const kinds: Record<string, [EditorKind, number]> = {
  smallint: ["integer", 21],
  integer: ["integer", 23],
  bigint: ["integer", 20],
  oid: ["integer", 26],
  numeric: ["decimal", 1700],
  "numeric(4,2)": ["decimal", 1700],
  "numeric(2,2)": ["decimal", 1700],
  "numeric(3,-2)": ["decimal", 1700],
  real: ["decimal", 700],
  "double precision": ["decimal", 701],
  uuid: ["uuid", 2950],
  date: ["date", 1082],
  "time without time zone": ["time", 1083],
  "timestamp without time zone": ["timestamp", 1114],
  "timestamp with time zone": ["timestamptz", 1184],
  jsonb: ["json", 3802],
  boolean: ["bool", 16],
  "character varying(5)": ["text", 1043],
  "character(3)": ["text", 1042],
  text: ["text", 25],
};
const check = (typeName: string, value: string) => {
  const [kind, typeOid] = kinds[typeName] ?? ["text", 25];
  return checkValue(kind, { typeOid, typeName }, value);
};

// Each of these was tried on PostgreSQL 16.
const ACCEPTED: Record<string, string[]> = {
  smallint: ["32767", "-32768", " 7 ", "+7", "1_000", "0x1F", "0b11", "0o17", "0xe"],
  bigint: ["9223372036854775807", "-9223372036854775808"],
  oid: ["-1", "4294967295"],
  numeric: ["1e5", "1E+5", ".5", "5.", "NaN", "infinity", "-inf", "1_000.5", "0x1F", " 4 "],
  "numeric(4,2)": ["99.99", "99.994", "1e1", "0.0001", "NaN", "0099.99", "9999e-2", "1e-50"],
  "numeric(2,2)": ["0.99", "0.994", "0"],
  "numeric(3,-2)": ["99900", "99949", "12"],
  real: ["1e38", "3.4028235e38", "infinity", "nan"],
  "double precision": ["1e308", ".5"],
  uuid: ["a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", "{a0eebc999c0b4ef8bb6d6bb9bd380a11}"],
  date: ["today", "Tomorrow", "infinity", "-infinity", "epoch", "2024-02-29", "2000-02-29"].concat([
    "12/30/2026",
    "Dec 30 2026",
    "20261230",
    "0001-02-29 BC",
    "J2451187",
    "2026-364",
  ]),
  "time without time zone": ["14:30", "24:00", "12:30:60", "2:30 pm", "now", "allballs", "1430"],
  "timestamp without time zone": ["2026-12-30T14:30:00Z", "tomorrow 10:00", "today allballs"],
  "timestamp with time zone": ["2026-12-30 14:30 Asia/Phnom_Penh", "now"],
  jsonb: ["{}", "1", '"a"', "null", " {} ", "1e5"],
  boolean: ["true", "T", "yes", "on", "of", "1", " true "],
  "character varying(5)": ["abcde", "abcde   ", "ខ្មែរ", "😀😀😀😀😀", ""],
  text: ["", "anything"],
};

test("what PostgreSQL accepts is never refused", () => {
  for (const [type, values] of Object.entries(ACCEPTED)) {
    for (const value of values) assert.equal(check(type, value), null, `${type} ${value}`);
  }
});

test("numbers: what is wrong, and how to write it", () => {
  assert.equal(check("integer", "abc"), "Use a whole number, like 12.");
  assert.match(check("integer", "1.5") ?? "", /no decimals/);
  assert.match(check("integer", "1,250") ?? "", /No commas/);
  assert.equal(check("smallint", "32768"), "Too large. The largest smallint is 32,767.");
  assert.equal(check("smallint", "-32769"), "Too small. The smallest smallint is -32,768.");
  assert.equal(check("numeric", "abc"), "Use a number, like 12.50.");
  assert.match(check("numeric", "1,5") ?? "", /commas/);
  // Rounding counts: 99.995 becomes 100.00.
  assert.equal(
    check("numeric(4,2)", "99.995"),
    "Too large. 2 digits fit before the decimal point.",
  );
  assert.equal(check("numeric(2,2)", "0.995"), "Too large. It must be smaller than 1.");
  assert.equal(check("numeric(3,-2)", "99950"), "Too large for numeric(3,-2).");
  assert.match(check("numeric(4,2)", "infinity") ?? "", /no infinity/);
  assert.equal(check("real", "1e39"), "Too large for real.");
  assert.equal(check("double precision", "1e400"), "Too large for double precision.");
});

test("dates and times: only what no way of reading makes right", () => {
  assert.equal(check("date", "abc"), "Use a date, like 2026-12-30, or today.");
  assert.equal(check("date", "2026-02-29"), "February 2026 has 28 days.");
  assert.equal(check("date", "2026-06-31"), "June has 30 days.");
  assert.match(check("date", "2026-13-01") ?? "", /no month 13/);
  assert.match(check("timestamp with time zone", "2026-12-30 25:00") ?? "", /Hours go up to 23/);
  assert.match(check("time without time zone", "12:60") ?? "", /minutes/);
  // Right or wrong depends on the server's DateStyle.
  assert.equal(check("date", "30/12/2026"), null);
});

test("text, JSON, UUID and booleans", () => {
  assert.equal(check("character varying(5)", "abcdefg"), "Too long: 7 characters, and 5 fit.");
  assert.match(check("character(3)", "abcd") ?? "", /Too long/);
  assert.match(check("jsonb", "{'a': 1}") ?? "", /double quotes/);
  assert.match(check("jsonb", "hello") ?? "", /double quotes/);
  assert.match(check("jsonb", '{"a": 1,}') ?? "", /Not valid JSON/);
  assert.match(check("uuid", "a0eebc99") ?? "", /UUID/);
  assert.equal(check("boolean", "maybe"), "Use true or false.");
});

const column = (name: string, typeName: string, extra = {}) => ({
  name,
  typeName,
  typeOid: kinds[typeName]?.[1] ?? 25,
  nullable: true,
  defaultValue: null,
  identity: null,
  generated: false,
  ...extra,
});
const columns = [
  column("id", "integer", { nullable: false, defaultValue: "nextval('x')" }),
  column("qty", "integer"),
  column("email", "text", { nullable: false }),
];
const text = (value: string): CellValue => ({ kind: "value", text: value });
const row = (id: string) => ({ kind: "key" as const, columns: ["id"], values: [id] });

test("staged edits that will fail are listed, with their row", () => {
  let changes = setCell(EMPTY_CHANGES, row("7"), "qty", "1", text("abc"));
  changes = setCell(changes, row("8"), "qty", "1", text("2"));
  changes = setCell(changes, row("9"), "qty", "1", text("x"));
  changes = toggleDeleted(changes, [row("9")]);
  changes = setNewCell(addNewRow(changes, { id: "n1", values: {} }), "n1", "qty", text("1.5"));
  assert.deepEqual(
    findProblems(changes, columns).map((p) => [p.rowName, p.column, p.sure]),
    [
      ["New row 1", "qty", true],
      // A trigger could still fill it in, so it is told and not held against the save.
      ["New row 1", "email", false],
      ["id 7", "qty", true],
    ],
  );
});

test("the server's refusal is found in the staged edits", () => {
  let changes = setCell(EMPTY_CHANGES, row("6"), "qty", "1", text("5"));
  changes = toggleDeleted(changes, [row("6")]);
  changes = setCell(changes, row("7"), "qty", "1", text("-1"));
  const rule = { name: "qty_positive", definition: "CHECK ((qty > 0))" };
  const place = { kind: "update" as const, index: 0, columns: ["id", "qty"], rule };
  // The row to be deleted was not sent as an update, so the first one is row 7.
  assert.deepEqual(
    refusedCells(changes, place, "no").map((p) => [p.rowName, p.column]),
    [["id 7", "qty"]],
  );
  assert.equal(
    refusalText({ message: "…", place }),
    "It breaks the rule qty_positive: CHECK ((qty > 0))",
  );
  assert.equal(
    refusalText({
      message: "Change 1 of 2 (update row id = 7) failed: value too long — nothing was saved.",
      place: { ...place, rule: null },
    }),
    "value too long",
  );
  assert.deepEqual(refusedCells(changes, { ...place, kind: "delete" }, "no"), []);
  assert.deepEqual(refusedCells(changes, { ...place, index: 5 }, "no"), []);
});
