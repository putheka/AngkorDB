import assert from "node:assert/strict";
import { test } from "node:test";

import { byteCount, hexPiece, lookKind, pieces, placeBeside, textPiece } from "./place.ts";

const area = { width: 1000, height: 600 };

test("under the cell, or above it when there is no room", () => {
  const under = placeBeside({ x: 100, y: 100, width: 150, height: 30 }, area);
  assert.deepEqual(under, { left: 100, top: 134, width: 420, maxHeight: 360 });
  const above = placeBeside({ x: 900, y: 540, width: 150, height: 30 }, area);
  assert.deepEqual(above, { left: 572, bottom: 64, width: 420, maxHeight: 360 });
});

test("beside the cell when the grid is low", () => {
  const place = placeBeside(
    { x: 100, y: 70, width: 150, height: 30 },
    { width: 1000, height: 180 },
  );
  assert.deepEqual(place, { left: 254, top: 8, width: 420, maxHeight: 164 });
});

test("it never covers the cell and never leaves the grid", () => {
  let shown = 0;
  for (const width of [150, 400, 900, 1600]) {
    for (const height of [80, 200, 420, 900]) {
      for (let x = -80; x < width; x += 37) {
        for (let y = 0; y < height; y += 29) {
          for (const cellWidth of [60, 300, 2000]) {
            const cell = { x, y, width: cellWidth, height: 30 };
            const place = placeBeside(cell, { width, height });
            if (!place) continue;
            shown += 1;
            const top = place.top ?? height - (place.bottom ?? 0) - place.maxHeight;
            const bottom = top + place.maxHeight;
            const right = place.left + place.width;
            const apart =
              right <= cell.x ||
              place.left >= cell.x + cell.width ||
              bottom <= cell.y ||
              top >= cell.y + 30;
            assert.ok(apart, JSON.stringify({ cell, width, height, place }));
            assert.ok(place.left >= 0 && right <= width && top >= 0 && bottom <= height);
          }
        }
      }
    }
  }
  assert.ok(shown > 1000);
});

test("no panel for a cell that is out of view", () => {
  assert.equal(placeBeside({ x: 100, y: -40, width: 150, height: 30 }, area), null);
  assert.equal(placeBeside({ x: 1000, y: 40, width: 150, height: 30 }, area), null);
});

test("what a value is shown as", () => {
  const value = (text: string) => ({ kind: "value", text });
  assert.equal(lookKind("jsonb", value("{}")), "json");
  assert.equal(lookKind("jsonb", value(`"${"a".repeat(1_000_001)}"`)), "text");
  assert.equal(lookKind("bytea", value("\\x00")), "bytes");
  assert.equal(lookKind("text", value("{}")), "text");
  assert.equal(lookKind("text", value("")), "empty");
  assert.equal(lookKind("jsonb", { kind: "null" }), "null");
});

test("the pieces of a text are the text", () => {
  const texts = [
    "one line\n".repeat(300),
    "words without a line end ".repeat(100),
    "😀".repeat(500),
    "x".repeat(1000),
    "short",
  ];
  for (const text of texts) {
    const all = pieces((from) => textPiece(text, from, 101), 1e6);
    assert.equal(all.texts.join(""), text);
    assert.equal(all.more, false);
    // No half emoji in any of them.
    assert.ok(all.texts.every((t) => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(t)));
  }
  assert.ok(pieces((from) => textPiece("a\n".repeat(200), from, 101), 3).texts[0]?.endsWith("\n"));
});

test("5 MB: the first piece is there at once", () => {
  const text = "lorem ipsum ".repeat(420_000);
  const start = performance.now();
  const first = pieces((from) => textPiece(text, from), 1);
  assert.ok(performance.now() - start < 50);
  assert.ok(first.more && (first.texts[0]?.length ?? 0) <= 20_000);
});

test("bytes as hex, with what can be read beside them", () => {
  const text = "\\x48656c6c6f000a2077";
  assert.equal(byteCount(text), 9);
  assert.equal(
    hexPiece(text, 0).text,
    "00000000  48 65 6c 6c 6f 00 0a 20  Hello.. \n00000008  77                       w",
  );
  assert.deepEqual(hexPiece(text, 0, 1).next, 8);
  assert.equal(hexPiece(text, 8, 1).next, null);
});
