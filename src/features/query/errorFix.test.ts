/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { asIdentifier, closest, distance, suggestFix } from "./errorFix.ts";

const known = {
  tables: [
    { name: "users", columns: ["id", "email", "name"] },
    { name: "orders", columns: ["id", "user_id", "total"] },
  ],
};
const error = (pgCode: string, message: string, hint: string | null = null) => ({
  pgCode,
  message,
  hint,
});

test("slips are counted, a swap once", () => {
  assert.equal(distance("emial", "email"), 1);
  assert.equal(distance("usres", "users"), 1);
  assert.equal(distance("", "abc"), 3);
  assert.equal(distance("total", "total"), 0);
});

test("only a clearly closest name is offered", () => {
  assert.equal(closest("emial", ["email", "name"]), "email");
  assert.equal(closest("zzz", ["email", "name"]), null);
  assert.equal(closest("cat", ["car", "can"]), null);
  assert.equal(closest("Email", ["email", "email"]), "email");
});

test("a misspelled column is looked for in the tables the statement names", () => {
  const missing = error("42703", 'column "emial" does not exist');
  assert.deepEqual(suggestFix(missing, "select emial from users", known), {
    wrong: "emial",
    right: "email",
  });
  assert.deepEqual(
    suggestFix(
      error("42703", "column o.totl does not exist"),
      "select o.totl from orders o",
      known,
    ),
    { wrong: "totl", right: "total" },
  );
});

test("Postgres's own suggestion comes first", () => {
  const hinted = error(
    "42703",
    "column users.mail does not exist",
    'Perhaps you meant to reference the column "users.email".',
  );
  assert.deepEqual(suggestFix(hinted, "select mail from users", known), {
    wrong: "mail",
    right: "email",
  });
});

test("a misspelled table, and errors that are about something else", () => {
  assert.deepEqual(
    suggestFix(error("42P01", 'relation "public.usres" does not exist'), "from usres", known),
    { wrong: "usres", right: "users" },
  );
  assert.equal(suggestFix(error("42601", "syntax error"), "selec 1", known), null);
});

test("a name that needs quotes gets them", () => {
  assert.equal(asIdentifier("email"), "email");
  assert.equal(asIdentifier("Name"), '"Name"');
  assert.equal(asIdentifier('a"b'), '"a""b"');
});
