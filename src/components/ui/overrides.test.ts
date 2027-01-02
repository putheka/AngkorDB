/// <reference types="node" />
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

/** The parts of `components/ui` that have a color and corners of their own. */
const CONTROLS =
  /<(Button|Input|Textarea|InputGroup|InputGroupInput|InputGroupButton|SelectTrigger|SelectContent|SelectItem|DropdownMenuContent|DropdownMenuItem|ContextMenuContent|ContextMenuItem|PopoverContent|TooltipContent|DialogContent|AlertDialogContent|CommandItem|TabsList|TabsTrigger)(?=[\s>])/g;
const LOOK =
  /^(?:[^\s:]+:)*!?(?:(?:bg|border|rounded|shadow|ring)(?:-\S+)?|text-(?!(?:2xs|xs|sm|base|xl|left|right|center|balance|pretty|wrap|nowrap|ellipsis)$)\S+)$/;

/** The opening tag that starts at `from`, up to its own `>`. */
function tagAt(source: string, from: number): string {
  let depth = 0;
  let quote = "";
  for (let i = from; i < source.length; i++) {
    const char = source.charAt(i);
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "`") quote = char;
    else if (char === "{") depth++;
    else if (char === "}") depth--;
    else if (char === ">" && depth === 0) return source.slice(from, i);
  }
  return source.slice(from);
}

/** What follows `className=`: a text, or an expression in braces. */
function classesOf(tag: string): string[] {
  const at = tag.indexOf("className=");
  if (at === -1) return [];
  const rest = tag.slice(at + "className=".length);
  let value = /^"[^"]*"/.exec(rest)?.[0] ?? "";
  if (rest.startsWith("{")) {
    let depth = 0;
    let end = 0;
    do {
      if (rest.charAt(end) === "{") depth++;
      if (rest.charAt(end) === "}") depth--;
      end++;
    } while (depth > 0 && end < rest.length);
    value = rest.slice(0, end);
  }
  return [...value.matchAll(/["`]([^"`]*)["`]/g)].flatMap((m) => (m[1] ?? "").split(/\s+/));
}

function overrides(source: string): string[] {
  return [...source.matchAll(CONTROLS)].flatMap((match) =>
    classesOf(tagAt(source, match.index))
      .filter((name) => LOOK.test(name))
      .map((name) => `${match[1] ?? ""}: ${name}`),
  );
}

test("finds a color or a corner, and leaves size and place alone", () => {
  assert.deepEqual(
    overrides('<Button onClick={() => go()} className="h-7 text-xs text-muted-foreground" />'),
    ["Button: text-muted-foreground"],
  );
  assert.deepEqual(overrides('<Input className={cn("w-4", on && "hover:bg-muted rounded")} />'), [
    "Input: hover:bg-muted",
    "Input: rounded",
  ]);
  assert.deepEqual(overrides('<Button className="ml-auto" /><p className="bg-muted" />'), []);
});

test("no screen gives a control a color or corner of its own", () => {
  const src = new URL("../../", import.meta.url);
  const found = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !/^(components\/ui|dev)\//.test(file))
    .flatMap((file) =>
      overrides(readFileSync(new URL(file, src), "utf8")).map((what) => `${file} ${what}`),
    );
  // Give the control a variant instead (components/ui), and show it in the gallery.
  assert.deepEqual(found, []);
});
