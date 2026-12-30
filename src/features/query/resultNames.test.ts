/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { resultName, subjectOf, tellApart } from "./resultNames.ts";

const cases: [string, string | null][] = [
  ["select * from users", "users"],
  ["SELECT u.id FROM public.Users u JOIN orders o ON o.user_id = u.id", "users"],
  ['select * from "Order Items"', "Order Items"],
  ["select * from orders where user_id in (select id from users)", "orders"],
  ["select (select count(*) from users) as n from orders", "orders"],
  ["select * from (select * from orders) x", "orders"],
  ["with late as (select * from orders) select * from late", "late"],
  ["insert into users (name) values ('a') returning id", "users"],
  ["update users set name = 'from orders' returning *", "users"],
  ["delete from only users returning id", "users"],
  ["show search_path", "search_path"],
  ["select now()", "now"],
  ["select current_user;", "current_user"],
  ["select 1", null],
  ["select 1, 2", null],
  ["values (1), (2)", null],
  ["select status, count(*) from orders group by status", "orders by status"],
  ["select o.status, count(*) from orders o group by o.status order by 2", "orders by status"],
  ["select date_trunc('month', at) as month, sum(total) from orders group by 1", "orders by month"],
  [
    "select date_trunc('month', at) as month from orders group by date_trunc('month', at)",
    "orders by month",
  ],
  ["select a, b, c from t group by a, b, c", "t by a, b, …"],
  ["select count(*) from orders group by 9", "orders"],
  ["", null],
];

test("a result is called by what its statement reads", () => {
  for (const [sql, name] of cases) assert.equal(subjectOf(sql), name, sql);
});

test("the comment above it wins", () => {
  const name = (sql: string, statement: string, before = 0) => {
    const start = sql.indexOf(statement);
    return resultName(sql, { start, end: start + statement.length }, before);
  };
  assert.equal(name("-- Late orders\nselect 1", "select 1"), "Late orders");
  assert.equal(name("/* Late orders */ select 1", "select 1"), "Late orders");
  assert.equal(name("/*\n * Late\n * more\n */\nselect 1", "select 1"), "Late");
  // The last line of several is the nearest.
  assert.equal(name("-- About\n-- Late orders\nselect 1", "select 1"), "Late orders");
  // Not above it: an empty line between, or behind the statement before.
  assert.equal(name("-- Notes\n\nselect * from t", "select * from t"), "t");
  assert.equal(name("select 1; -- one\nselect * from t", "select * from t", 9), "t");
  assert.equal(name("-- =======\nselect * from t", "select * from t"), "t");
  // The range may start at the comment.
  assert.equal(resultName("-- Late\nselect 1", { start: 0, end: 16 }), "Late");
  assert.equal(name(`-- ${"long ".repeat(20)}\nselect 1`, "select 1")?.length, 40);
});

test("ten results can be told apart", () => {
  assert.deepEqual(tellApart(["users", null, "users", null, "users 2", "users"]), [
    "users",
    "Result 2",
    "users 2",
    "Result 4",
    "users 2 2",
    "users 3",
  ]);
  assert.equal(new Set(tellApart(Array<string>(10).fill("orders"))).size, 10);
});
