/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { nextHold, type Hold, type HoldEvent } from "./hold.ts";

const down = (key: string, more: { repeat?: boolean; withOthers?: boolean } = {}): HoldEvent => ({
  type: "down",
  key,
  repeat: false,
  withOthers: false,
  ...more,
});
const up = (key: string): HoldEvent => ({ type: "up", key });
const waited: HoldEvent = { type: "waited" };
const after = (...events: HoldEvent[]) => events.reduce<Hold>(nextHold, "idle");

test("⌘ alone, for long enough, asks", () => {
  assert.equal(after(down("Meta")), "waiting");
  assert.equal(after(down("Meta"), down("Meta", { repeat: true }), waited), "shown");
  assert.equal(after(down("Meta"), waited, up("Meta")), "idle");
});

test("a shortcut never does, however long ⌘ stays down after it", () => {
  assert.equal(after(down("Meta"), down("c"), waited), "spent");
  assert.equal(
    after(down("Meta"), down("c"), up("c"), down("Meta", { repeat: true }), waited),
    "spent",
  );
  assert.equal(after(down("Shift"), down("Meta", { withOthers: true }), waited), "spent");
  assert.equal(after(down("Meta"), { type: "used" }, waited), "spent");
});

test("the next key hides it, and ⌘ pressed again asks again", () => {
  assert.equal(after(down("Meta"), waited, down("s")), "spent");
  assert.equal(after(down("Meta"), waited, down("s"), up("Meta"), down("Meta"), waited), "shown");
  // Its release was never heard: another app had the keyboard.
  assert.equal(after(down("Meta"), down("s"), down("Meta"), waited), "shown");
});

test("leaving the window ends it", () => {
  assert.equal(after(down("Meta"), { type: "left" }, waited), "idle");
  assert.equal(after(down("Meta"), waited, { type: "left" }), "idle");
  assert.equal(after(down("a"), waited, { type: "used" }), "idle");
});
