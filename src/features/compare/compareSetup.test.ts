/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildSpec,
  checkCompare,
  checkFilter,
  checkPick,
  compareTitle,
  defaultColumns,
  type CompareTable,
} from "./compareSetup.ts";

const table = (
  name: string,
  columns: [string, string][],
  key: string[] | null,
  kind: CompareTable["kind"] = "table",
  schema = "public",
): CompareTable => ({
  schema,
  name,
  kind,
  columns: columns.map(([n, t]) => ({ name: n, typeName: t })),
  constraints: key ? [{ kind: "primaryKey", columns: key }] : [],
});

const users = table(
  "users",
  [
    ["id", "bigint"],
    ["email", "text"],
    ["age", "integer"],
    ["note", "text"],
  ],
  ["id"],
);

test("two tables with the same key can be compared; columns are told apart", () => {
  const other = table(
    "users",
    [
      ["id", "bigint"],
      ["email", "text"],
      ["age", "bigint"],
      ["nick", "text"],
    ],
    ["id"],
  );
  const check = checkCompare(users, other);
  assert.deepEqual(check.problems, []);
  assert.deepEqual(check.key, ["id"]);
  assert.deepEqual(
    check.shared.map((c) => [c.name, c.differs]),
    [
      ["id", false],
      ["email", false],
      ["age", true],
    ],
  );
  assert.deepEqual(check.onlySource, ["note"]);
  assert.deepEqual(check.onlyTarget, ["nick"]);
  // The key is never in the list of columns to pick from.
  assert.deepEqual(defaultColumns(check), ["email", "age"]);
});

test("a table without a primary key is refused with the table named", () => {
  const check = checkCompare(table("log", [["a", "text"]], null), users);
  assert.equal(check.problems.length, 1);
  assert.match(check.problems[0] ?? "", /public\.log has no primary key/);
  assert.deepEqual(check.key, []);
  const both = checkCompare(table("a", [["x", "int"]], null), table("b", [["x", "int"]], null));
  assert.equal(both.problems.length, 2);
});

test("views and other kinds are refused", () => {
  const view = table("v", [["id", "bigint"]], null, "view");
  const check = checkCompare(view, users);
  assert.match(check.problems.join(" "), /public\.v is not a table/);
  assert.doesNotMatch(check.problems.join(" "), /no primary key/);
});

test("the keys must be the same columns, in any order", () => {
  const a = table(
    "a",
    [
      ["x", "int"],
      ["y", "int"],
    ],
    ["x", "y"],
  );
  const b = table(
    "b",
    [
      ["x", "int"],
      ["y", "int"],
    ],
    ["y", "x"],
  );
  assert.deepEqual(checkCompare(a, b).problems, []);
  assert.deepEqual(checkCompare(a, b).key, ["x", "y"]);
  const c = table(
    "c",
    [
      ["x", "int"],
      ["y", "int"],
    ],
    ["x"],
  );
  assert.match(
    checkCompare(a, c).problems[0] ?? "",
    /The primary keys differ: a \(x, y\) and c \(x\)/,
  );
});

test("a key that can't be matched because its types differ is refused", () => {
  const text = table("t", [["id", "text"]], ["id"]);
  const check = checkCompare(table("t", [["id", "bigint"]], ["id"]), text);
  assert.match(check.problems[0] ?? "", /key column id is bigint in t but text in t/);
  // Sizes of one kind are fine.
  const ok = checkCompare(
    table("t", [["id", "integer"]], ["id"]),
    table("t", [["id", "bigint"]], ["id"]),
  );
  assert.deepEqual(ok.problems, []);
});

test("the filter is one piece of SQL or nothing", () => {
  assert.equal(checkFilter(""), null);
  assert.equal(checkFilter("  "), null);
  assert.equal(checkFilter("created_at > '2024-01-01'"), null);
  assert.match(checkFilter("a = 1; DROP TABLE x") ?? "", /";"/);
  assert.match(checkFilter("a = 1 -- x") ?? "", /comment/);
  assert.match(checkFilter("a = 'x") ?? "", /quote/);
});

test("the spec keeps the key, the picked columns that exist and a trimmed filter", () => {
  const check = checkCompare(users, users);
  const pick = {
    source: { schema: "public", table: "users" },
    target: { connectionId: "c2", connectionName: "Staging", schema: "public", table: "users" },
    columns: ["email", "nope", "id"],
    where: "  age > 18 ",
  };
  const spec = buildSpec(check, pick);
  assert.ok(!("error" in spec));
  assert.deepEqual(spec.key, ["id"]);
  assert.deepEqual(spec.columns, ["email"]);
  assert.equal(spec.where, "age > 18");
  assert.equal(compareTitle(spec), "Compare users");
  // With both names known, the title has both ends.
  const at = (table: string, connectionName: string) => ({
    ...spec,
    source: { ...spec.source, connectionName: "Staging" },
    target: { ...spec.target, table, connectionName },
  });
  assert.equal(compareTitle(at("users", "Production")), "users: Staging, Production");
  assert.equal(
    compareTitle(at("users_old", "Production")),
    "users in Staging, users_old in Production",
  );
  assert.equal(compareTitle(at("users_old", "Staging")), "users, users_old: Staging");
  assert.equal(
    compareTitle({ ...spec, target: { ...spec.target, table: "users_old" } }),
    "Compare users with users_old",
  );

  assert.deepEqual(buildSpec(check, { ...pick, where: "a; b" }), {
    error: 'The filter: it can\'t contain a ";".',
  });
  const bad = checkCompare(table("x", [["a", "int"]], null), users);
  assert.match((buildSpec(bad, pick) as { error: string }).error, /no primary key/);
});

test("a table can't be compared with itself, nor with nothing", () => {
  const here = { connectionId: "c1", schema: "public", table: "users" };
  assert.match(checkPick(here, null) ?? "", /Pick the table/);
  assert.match(checkPick(here, { ...here }) ?? "", /same table/);
  assert.equal(checkPick(here, { ...here, connectionId: "c2" }), null);
  assert.equal(checkPick(here, { ...here, schema: "archive" }), null);
  assert.equal(checkPick(here, { ...here, table: "users_old" }), null);
});
