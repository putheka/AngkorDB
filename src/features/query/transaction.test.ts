/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { canCommit, holdsTransaction, transactionHint, transactionLabel } from "./transaction.ts";

test("only an open or failed transaction is one to end", () => {
  assert.equal(holdsTransaction("idle"), false);
  assert.equal(holdsTransaction("open"), true);
  assert.equal(holdsTransaction("failed"), true);
});

test("a failed transaction can't be committed, only rolled back", () => {
  assert.equal(canCommit("open"), true);
  assert.equal(canCommit("failed"), false);
  assert.equal(canCommit("idle"), false);
});

test("there are words for a transaction exactly when there is one", () => {
  for (const state of ["idle", "open", "failed"] as const) {
    assert.equal(transactionLabel(state) !== null, holdsTransaction(state));
    assert.equal(transactionHint(state) !== null, holdsTransaction(state));
  }
  assert.match(transactionLabel("failed") ?? "", /roll back/i);
});
