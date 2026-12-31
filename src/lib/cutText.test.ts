/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { canCut, cutText, isRightToLeft, textCells } from "./cutText.ts";

const SAMPLES = [
  "ភាសាខ្មែរ ស្ត្រី ក្រុមហ៊ុន ញ៉ាំ",
  "ภาษาไทย ที่ปู่ ญี่ปุ่น น้ำ",
  "اللغة العربية مُحَمَّد",
  "中文数据库 日本語 한국어",
  "👩‍👩‍👧 🇰🇭🇹🇭🇫🇷 🙏🏽 ❤️",
  "Plain, café, cafe\u0301",
];

test("a cut never splits a letter from its marks", () => {
  const segmenter = new Intl.Segmenter("km", { granularity: "grapheme" });
  for (const text of SAMPLES) {
    const starts = new Set([...segmenter.segment(text)].map((s) => s.index));
    for (let max = 1; max < text.length; max++) {
      const kept = cutText(text, max).slice(0, -1);
      // What a space was taken off of is cut at that space.
      assert.ok(starts.has(kept.length), `${text} at ${max}: ${kept}`);
    }
  }
});

test("a Khmer consonant below another stays with it", () => {
  // ខ + coeng + ម is one stack.
  assert.equal(canCut("ខ្មែរ", 1), false);
  assert.equal(canCut("ខ្មែរ", 2), false);
  assert.equal(canCut("ខ្មែរ", 4), true);
});

test("short text is kept, long text gets one ellipsis", () => {
  assert.equal(cutText("orders", 6), "orders");
  assert.equal(cutText("orders of today", 7), "orders…");
  assert.equal(cutText("orders of today", 10, 9), "orders of…");
});

test("widths follow what is seen, not how it is stored", () => {
  assert.equal(textCells("orders"), 6);
  assert.equal(textCells("ខ្មែរ"), 3); // five characters, two of them marks
  assert.equal(textCells("中文"), 3.6);
  assert.equal(textCells("👩‍👩‍👧"), 2.2);
  assert.equal(textCells("🇰🇭"), 2.2);
  assert.equal(textCells("🙏🏽"), 2.2);
});

test("the first letter says where text starts", () => {
  assert.equal(isRightToLeft("اللغة"), true);
  assert.equal(isRightToLeft("12 שלום"), true);
  assert.equal(isRightToLeft("PostgreSQL اللغة"), false);
  assert.equal(isRightToLeft("ភាសា"), false);
  assert.equal(isRightToLeft("5"), false);
});
