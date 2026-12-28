import assert from "node:assert/strict";
import { test } from "node:test";

import { parseSelect, runSelect, SelectError, type DemoTable } from "./select.ts";

const int = (name: string) => ({ name, typeOid: 20, typeName: "bigint" });
const text = (name: string) => ({ name, typeOid: 25, typeName: "text" });
const TABLES: Record<string, DemoTable> = {
  "public.temples": {
    columns: [int("id"), text("name"), text("religion")],
    rows: [
      ["1", "Angkor Wat", "Hindu"],
      ["2", "Bayon", "Buddhist"],
      ["10", "Lolei", null],
    ],
  },
  "public.visits": {
    columns: [int("id"), int("temple_id")],
    rows: [
      ["1", "1"],
      ["2", "2"],
      ["3", "1"],
    ],
  },
};
const run = (sql: string) =>
  runSelect(parseSelect(sql), (schema, name) => TABLES[`${schema}.${name}`] ?? null);
const fails = (sql: string, code: string | null, message: RegExp) =>
  assert.throws(
    () => run(sql),
    (e) => e instanceof SelectError && e.pgCode === code && message.test(e.message),
  );

test("reads columns, filters, sorts numbers as numbers and pages", () => {
  assert.deepEqual(run("SELECT * FROM temples LIMIT 1;").rows, [["1", "Angkor Wat", "Hindu"]]);
  assert.deepEqual(run("select id from public.temples order by id desc").rows, [
    ["10"],
    ["2"],
    ["1"],
  ]);
  assert.deepEqual(run("select name from temples where id >= 2 and name ilike 'b%'").rows, [
    ["Bayon"],
  ]);
  assert.deepEqual(run("select id from temples order by 1 limit 1 offset 1").rows, [["2"]]);
});

test("NULL never equals anything", () => {
  assert.equal(run("select id from temples where religion <> 'Hindu'").rows.length, 1);
  assert.equal(run("select id from temples where religion not in ('Hindu')").rows.length, 1);
  assert.deepEqual(run("select name from temples where religion is null").rows, [["Lolei"]]);
});

test("joins and groups", () => {
  const result = run(`-- busiest
    select t.name, count(*) as visits from visits v join temples t on t.id = v.temple_id
    group by t.name order by visits desc`);
  assert.deepEqual(result.rows, [
    ["Angkor Wat", "2"],
    ["Bayon", "1"],
  ]);
  assert.deepEqual(
    run(`select t.name, count(v.id) from temples t left join visits v on v.temple_id = t.id
      group by 1 order by count(v.id), t.name`).rows,
    [
      ["Lolei", "0"],
      ["Bayon", "1"],
      ["Angkor Wat", "2"],
    ],
  );
  assert.deepEqual(run("select count(*), sum(id), round(avg(id), 2) from temples").rows, [
    ["3", "13", "4.33"],
  ]);
  assert.deepEqual(run("select count(*) from temples where id > 99").rows, [["0"]]);
});

test("mistakes get the error Postgres gives", () => {
  fails("select nam from temples", "42703", /"nam" does not exist/);
  fails("select * from temple", "42P01", /relation "temple"/);
  fails("select name, count(*) from temples", "42803", /GROUP BY/);
  fails("select id from visits v join temples t on t.id = v.temple_id", "42702", /ambiguous/);
  fails("select * from temples where", "42601", /end of input/);
  fails("select * from temples limit 5 oops", "42601", /near "oops"/);
});

test("what it can't run is refused, not guessed", () => {
  for (const sql of [
    "select 1",
    "select id * 2 from temples",
    "select * from temples where id = 1 or id = 2",
    "select distinct name from temples",
    "with x as (select 1) select * from x",
    "select upper(name) from temples",
    "select * from (select 1) x",
    "select name from temples group by name having count(*) > 1",
  ])
    fails(sql, null, /This demo doesn't run/);
});
