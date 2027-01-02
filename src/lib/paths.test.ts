import assert from "node:assert/strict";
import { test } from "node:test";

import { allowedName, fileName } from "./paths.ts";

test("the name of a file is cut off its path as the system writes it", () => {
  assert.equal(fileName("/Users/me/a.csv", false), "a.csv");
  assert.equal(fileName("/Users/me/odd\\name.csv", false), "odd\\name.csv");
  assert.equal(fileName("C:\\Users\\me\\a.csv", true), "a.csv");
  assert.equal(fileName("C:/Users/me/a.csv", true), "a.csv");
  assert.equal(fileName("C:\\backups\\shop\\", true), "shop");
  assert.equal(fileName("a.csv", true), "a.csv");
});

test("a suggested name has nothing that Windows refuses", () => {
  assert.equal(allowedName('a:b?"c".csv', true), "a_b__c_.csv");
  assert.equal(allowedName("con.csv", true), "_con.csv");
  assert.equal(allowedName("contacts.csv", true), "contacts.csv");
  assert.equal(allowedName("LPT1", true), "_LPT1");
  assert.equal(allowedName("notes. ", true), "notes");
  assert.equal(allowedName("...", true), "file");
  assert.equal(allowedName("a:b.csv", false), "a:b.csv");
});
