import assert from "node:assert/strict";
import { test } from "node:test";

import { slashAt, textFor } from "./slash.ts";

const at = (text: string) => slashAt(text, text.length);

test("a slash counts where a statement or a subquery can begin", () => {
  assert.equal(at("/"), 0);
  assert.equal(at("  /ord"), 2);
  assert.equal(at("/Orders placed today"), 0);
  assert.equal(at("SELECT 1;\n/ord"), 10);
  assert.equal(at("SELECT * FROM (/ord"), 15);
});

test("divisions and comments are left alone", () => {
  assert.equal(at("SELECT a /b"), null);
  assert.equal(at("SELECT total\n  / count"), null);
  assert.equal(at("/* a"), null);
  assert.equal(at("// a"), null);
  assert.equal(at("/ a"), null);
  assert.equal(at("SELECT 1"), null);
});

test("a subquery goes in without its semicolon", () => {
  const text = "SELECT * FROM (/ord";
  assert.equal(textFor("SELECT 1 ;\n", text, 15), "SELECT 1");
  assert.equal(textFor("SELECT 1;\n", "/ord", 0), "SELECT 1;");
});
