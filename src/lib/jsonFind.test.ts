/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseJson } from "./json.ts";
import { depthThatFits, findInJson, namesAlong, postgresPath, sameValueWhere } from "./jsonFind.ts";

const doc = parseJson(`{
  "address": {"city": "Paris", "zip": 12345678901234567890},
  "tags": ["paris", {"it's \\\\ odd": null}],
  "active": true,
  "0": "zero"
}`);

test("text is found in keys and values, from top to bottom", () => {
  const found = (query: string) => findInJson(doc, query).matches;
  assert.deepEqual(found("PARIS"), [
    { path: [0, 0], part: "value" },
    { path: [1, 0], part: "value" },
  ]);
  assert.deepEqual(found("cit"), [{ path: [0, 0], part: "key" }]);
  assert.deepEqual(found("567890"), [{ path: [0, 1], part: "value" }]);
  assert.deepEqual(found("tru"), [{ path: [2], part: "value" }]);
  assert.deepEqual(found("  "), []);
  assert.deepEqual(findInJson(parseJson("[1,1,1]"), "1", 2), {
    matches: [
      { path: [0], part: "value" },
      { path: [1], part: "value" },
    ],
    more: true,
  });
  assert.equal(findInJson(parseJson("[1,1]"), "1", 2).more, false);
});

test("the path is what Postgres reads", () => {
  assert.equal(postgresPath("profile", doc, [0, 0]), "profile->'address'->>'city'");
  assert.equal(postgresPath("profile", doc, [0]), "profile->'address'");
  assert.equal(postgresPath("My Col", doc, [1, 0]), `"My Col"->'tags'->>0`);
  assert.equal(postgresPath("profile", doc, [1, 1, 0]), "profile->'tags'->1->>E'it''s \\\\ odd'");
  // The key "0" is not the first item.
  assert.equal(postgresPath("profile", doc, [3]), "profile->>'0'");
  assert.equal(postgresPath("profile", doc, []), "profile");
  assert.equal(postgresPath("profile", parseJson('"x"'), []), "profile#>>'{}'");
});

test("the rows with the same value", () => {
  const where = (path: number[]) => sameValueWhere("profile", doc, path);
  assert.equal(where([0, 0]), "profile->'address'->>'city' = 'Paris'");
  assert.equal(where([0, 1]), "profile->'address'->>'zip' = '12345678901234567890'");
  assert.equal(where([1, 1, 0]), "profile->'tags'->1->>E'it''s \\\\ odd' IS NULL");
  assert.equal(where([2]), "profile->>'active' = 'true'");
  assert.equal(where([0]), null);
});

test("a place has the same name in every document", () => {
  assert.deepEqual(namesAlong(doc, [1, 1, 0]), ["tags", 1, "it's \\ odd"]);
  assert.deepEqual(namesAlong(doc, []), []);
});

test("it opens as deep as there is room", () => {
  // 1 line, then 4, then 4, then 1.
  assert.equal(depthThatFits(doc, 100, 100), 3);
  assert.equal(depthThatFits(doc, 9, 100), 2);
  assert.equal(depthThatFits(doc, 8, 100), 1);
  assert.equal(depthThatFits(doc, 1, 100), 1);
  assert.equal(depthThatFits(doc, 9, 100, 1), 1);
  assert.equal(depthThatFits(parseJson("1"), 9, 100), 1);
});
