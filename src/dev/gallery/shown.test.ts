import assert from "node:assert/strict";
import { test } from "node:test";

import { shownStyles } from "./shown.ts";

test("a state can be shown without the pointer", () => {
  assert.equal(
    shownStyles(".hover\\:bg-muted { &:hover { color: red; } }"),
    '.hover\\:bg-muted { &:is(:hover, [data-show="hover"]) { color: red; } }',
  );
  assert.equal(shownStyles(".a:hover{}"), '.a:is(:hover, [data-show="hover"]){}');
  assert.equal(
    shownStyles(".active\\:x:active:not([aria-haspopup]){}"),
    '.active\\:x:is(:active, [data-show="press"]):not([aria-haspopup]){}',
  );
  assert.equal(shownStyles(".b:focus-visible{}"), '.b:is(:focus-visible, [data-show="focus"]){}');
});

test("other states and media queries stay as they are", () => {
  for (const css of [".a:focus{}", ".a:focus-within{}", "@media (hover: hover){}", ".hover\\:a{}"])
    assert.equal(shownStyles(css), css);
});
