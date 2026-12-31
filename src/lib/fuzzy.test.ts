/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { fuzzyMatch, nearMatch, withoutPoorGuesses } from "./fuzzy.ts";

const bold = (query: string, text: string) =>
  nearMatch(query, text)
    ?.indices.map((i) => text.charAt(i))
    .join("");

test("the first letters of words find a name", () => {
  assert.deepEqual(fuzzyMatch("oi", "order_items")?.indices, [0, 6]);
  const score = (text: string) => fuzzyMatch("oi", text)?.score ?? 0;
  assert.ok(score("order_items") > score("invoices"));
});

test("one typo still finds a name", () => {
  assert.equal(bold("ordres", "orders"), "orders"); // swapped
  assert.equal(bold("ordars", "orders"), "ordrs"); // another letter
  assert.equal(bold("custmers", "customers"), "custmers"); // left out: typed in order anyway
  assert.equal(bold("orrders", "orders"), "orders"); // too many
  assert.equal(bold("itmes", "order_items"), "items"); // a later word
  assert.equal(nearMatch("ordres", "orders")?.guess, true);
  assert.equal(nearMatch("orders", "orders")?.guess, false);
});

test("what is too short, two typos, a wrong start or another number is not a typo", () => {
  for (const [query, text] of [
    ["odr", "ord"],
    ["odrres", "orders"],
    ["prders", "orders"],
    ["users1", "users2"],
    ["users12", "users1"],
    ["temsi", "items"],
  ] as const) {
    assert.equal(nearMatch(query, text), null, `${query} ~ ${text}`);
  }
});

test("a guess gives way to what has the typed letters in one piece, not to a scattered match", () => {
  const hits = (query: string, texts: string[]) =>
    withoutPoorGuesses(
      texts.flatMap((text) => {
        const found = nearMatch(query, text);
        return found ? [{ text, ...found }] : [];
      }),
    )
      .sort((a, b) => b.score - a.score)
      .map((h) => h.text);
  assert.deepEqual(hits("user", ["users", "used_items"]), ["users"]);
  // `order_items` has o-r-d-r-e-s in it, far apart: what was meant is still first.
  assert.deepEqual(hits("ordres", ["order_items", "orders"]), ["orders", "order_items"]);
});
