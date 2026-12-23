/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseInline, parseMarkdown, type Block, type Inline } from "./markdown.ts";

/** The tree reduced to a compact string, for readable assertions. */
const show = (inline: readonly Inline[]): string =>
  inline
    .map((n) => {
      switch (n.t) {
        case "text":
          return n.text;
        case "code":
          return `<c>${n.text}</c>`;
        case "strong":
          return `<b>${show(n.children)}</b>`;
        case "em":
          return `<i>${show(n.children)}</i>`;
        case "link":
          return `<a ${n.url}>${show(n.children)}</a>`;
      }
    })
    .join("");

test("inline: bold, italic, code and nesting", () => {
  assert.equal(show(parseInline("a **b** *c* `d` e")), "a <b>b</b> <i>c</i> <c>d</c> e");
  assert.equal(show(parseInline("**bold *and italic***")), "<b>bold <i>and italic</i></b>");
  assert.equal(show(parseInline("snake_case_name and _it_")), "snake_case_name and <i>it</i>");
  assert.equal(show(parseInline("2 * 3 * 4")), "2 * 3 * 4", "spaced stars are not emphasis");
  assert.equal(show(parseInline("`**no**`")), "<c>**no**</c>");
  assert.equal(show(parseInline("unclosed **bold and `code")), "unclosed **bold and `code");
  assert.equal(show(parseInline("\\*not\\* italic")), "*not* italic");
});

test("inline: links are shown only for safe addresses and are never script", () => {
  assert.equal(
    show(parseInline("[docs](https://example.com/a?b=1)")),
    "<a https://example.com/a?b=1>docs</a>",
  );
  assert.equal(show(parseInline("[me](mailto:a@b.co)")), "<a mailto:a@b.co>me</a>");
  for (const bad of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "data:text/html,<script>1</script>",
    "file:///etc/passwd",
    "//evil.example",
    "/relative",
    "https://a b",
    'https://x"onclick=1',
  ]) {
    const out = parseInline(`[click](${bad})`);
    assert.ok(
      out.every((n) => n.t !== "link"),
      bad,
    );
    assert.equal(show(out), "click", bad);
  }
});

test("inline: images are never loaded, and HTML stays text", () => {
  const image = parseInline("![a cat](http://x.example/cat.png)");
  assert.equal(show(image), "<i>a cat</i>");
  assert.equal(show(parseInline("![](http://x.example/t.png)")), "<i>image</i>");
  const html = "<img src=x onerror=alert(1)><script>alert(1)</script> <b>x</b>";
  assert.equal(show(parseInline(html)), html);
});

test("inline: huge or deeply nested text is left alone, not made slow", () => {
  const huge = "*".repeat(50_000);
  assert.equal(show(parseInline(huge)), huge);
  const deep = "*a ".repeat(2000);
  const started = Date.now();
  parseInline(deep);
  assert.ok(Date.now() - started < 1000);
  const nested = `${"**a ".repeat(30)}${"**".repeat(30)}`;
  assert.ok(show(parseInline(nested)).length > 0);
});

const types = (blocks: readonly Block[]) => blocks.map((b) => b.t).join(",");

test("blocks: headings, paragraphs, rules and quotes", () => {
  const blocks = parseMarkdown(
    "# Title\n\nSome **text**\nover two lines.\n\n---\n\n> quoted\n> more\n",
  );
  assert.equal(types(blocks), "heading,paragraph,rule,quote");
  const [h, p, , q] = blocks;
  assert.ok(h?.t === "heading" && h.level === 1 && show(h.inline) === "Title");
  assert.ok(p?.t === "paragraph" && show(p.inline) === "Some <b>text</b> over two lines.");
  assert.ok(q?.t === "quote" && show(q.inline) === "quoted more");
  const h6 = parseMarkdown("####### seven");
  assert.equal(types(h6), "paragraph", "seven hashes are not a heading");
});

test("blocks: lists, numbered lists and continued items", () => {
  const blocks = parseMarkdown("- one\n- two *x*\n  continued\n\n1. first\n2) second\n");
  assert.equal(types(blocks), "list,list");
  const [bullets, numbers] = blocks;
  assert.ok(bullets?.t === "list" && !bullets.ordered && bullets.items.length === 2);
  assert.ok(bullets?.t === "list" && show(bullets.items[1] ?? []) === "two <i>x</i> continued");
  assert.ok(numbers?.t === "list" && numbers.ordered && numbers.items.length === 2);
});

test("blocks: code fences keep everything as text, and an open one runs to the end", () => {
  const blocks = parseMarkdown(
    "```sql\nSELECT *\nFROM <b>t</b>; -- **x**\n```\nafter\n\n~~~\nopen\nstill code",
  );
  assert.equal(types(blocks), "code,paragraph,code");
  const [a, , c] = blocks;
  assert.ok(a?.t === "code" && a.lang === "sql" && a.text === "SELECT *\nFROM <b>t</b>; -- **x**");
  assert.ok(c?.t === "code" && c.text === "open\nstill code");
});

test("blocks: windows line breaks and an empty cell", () => {
  assert.equal(types(parseMarkdown("# A\r\n\r\ntext\r\n")), "heading,paragraph");
  assert.deepEqual(parseMarkdown(""), []);
  assert.deepEqual(parseMarkdown("  \n\n  "), []);
});
