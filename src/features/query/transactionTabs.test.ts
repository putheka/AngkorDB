/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { openTransactions } from "./transactionTabs.ts";

const tabs = [
  { id: "query:1", title: "Query 1" },
  { id: "query:2", title: "Query 2" },
  { id: "query:3", title: "Query 3" },
];

test("only tabs with an open or failed transaction are listed, in tab order", () => {
  const open = openTransactions(tabs, {
    "query:3": "failed",
    "query:1": "open",
    "query:2": "idle",
  });
  assert.deepEqual(
    open.map((t) => [t.tabId, t.state]),
    [
      ["query:1", "open"],
      ["query:3", "failed"],
    ],
  );
});

test("a tab with no known state has no transaction", () => {
  assert.deepEqual(openTransactions(tabs, {}), []);
});

test("`only` limits the list to the tabs being closed", () => {
  const states = { "query:1": "open", "query:2": "open" } as const;
  assert.deepEqual(
    openTransactions(tabs, states, ["query:2"]).map((t) => t.tabId),
    ["query:2"],
  );
  assert.deepEqual(openTransactions(tabs, states, ["query:3"]), []);
});
