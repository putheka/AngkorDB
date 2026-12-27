/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ConnectionConfig } from "../../bindings.ts";
import { matchesConnection, readyConnection, sectionsOf } from "./connectionList.ts";

const connection = (id: string, name: string, group: string | null): ConnectionConfig =>
  ({ id, name, group, host: `${id}.example`, database: "app", user: "me" }) as ConnectionConfig;

const all = [
  connection("1", "Beta", "Work"),
  connection("2", "alpha", "Work"),
  connection("3", "Scratch", null),
  connection("4", "Dev", "Local"),
];
const names = (openedAt: Record<string, number>) =>
  sectionsOf(all, openedAt).map((s) => [s.name, s.items.map((c) => c.name)]);

test("groups come by name, ungrouped last, and names in order until one is used", () => {
  assert.deepEqual(names({}), [
    ["Local", ["Dev"]],
    ["Work", ["alpha", "Beta"]],
    ["Other", ["Scratch"]],
  ]);
});

test("inside its group the one used last is on top, and it is the one ready to open", () => {
  assert.deepEqual(names({ "1": 50 })[1], ["Work", ["Beta", "alpha"]]);
  assert.equal(readyConnection(sectionsOf(all, { "1": 50, "3": 90 }), { "1": 50, "3": 90 }), "3");
  assert.equal(readyConnection(sectionsOf(all, {}), {}), "4");
  assert.equal(readyConnection([], {}), null);
});

test("typing matches the name, the server, the database, the user and the group", () => {
  const [beta] = all;
  assert.ok(beta);
  for (const query of ["bet", "1.EXAMPLE", "app", "work", " "]) {
    assert.equal(matchesConnection(beta, query), true, query);
  }
  assert.equal(matchesConnection(beta, "scratch"), false);
});
