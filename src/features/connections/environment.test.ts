/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { ENVIRONMENTS, environmentTag, isCareful, suggestEnvironment } from "./environment.ts";

test("the tag is the group in capitals, in the connection's color", () => {
  assert.deepEqual(environmentTag({ group: "Work", color: "red" }), {
    label: "WORK",
    color: "red",
  });
});

test("without a group the tag names the environment, and with neither there is none", () => {
  assert.equal(environmentTag({ group: null, color: "red" })?.label, "PRODUCTION");
  assert.equal(environmentTag({ group: "   ", color: "green" })?.label, "LOCAL");
  assert.equal(environmentTag({ group: null, color: "none" }), null);
});

test("only red means careful", () => {
  assert.equal(isCareful({ color: "red" }), true);
  assert.equal(isCareful({ color: "yellow" }), false);
  assert.equal(isCareful({ color: "none" }), false);
});

const suggest = (host: string, name = "", tunnelled = false) =>
  suggestEnvironment({ host, name, tunnelled });

test("an address or a name can suggest an environment", () => {
  assert.equal(suggest("localhost"), "green");
  assert.equal(suggest("127.0.0.1"), "green");
  assert.equal(suggest("db-prod-1.acme.com"), "red");
  assert.equal(suggest("10.0.0.4", "Shop production"), "red");
  assert.equal(suggest("db.staging.acme.com"), "yellow");
  assert.equal(suggest("db.acme.com"), null);
});

test("a word that only starts like prod is not production, and a tunnel is not this Mac", () => {
  assert.equal(suggest("products-db.acme.com"), null);
  assert.equal(suggest("localhost", "", true), null);
  assert.equal(suggest("localhost", "prod copy"), "red");
});

test("every color a connection could be saved with is one of the environments", () => {
  assert.deepEqual(
    ENVIRONMENTS.map((e) => e.value),
    ["none", "green", "yellow", "red"],
  );
});
