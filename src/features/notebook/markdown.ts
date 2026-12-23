/**
 * A small, safe Markdown reader for notebook text cells (ANG-118). It makes a tree of plain
 * values, never HTML: the page draws the tree with React elements, so nothing in a notebook
 * (it can come from anyone) can become markup, a script or a request. Raw HTML is text, images
 * are their description, and a link is its text and address, never something to click.
 *
 * Supported: headings, paragraphs, bullet and numbered lists, quotes, code blocks, rules, and
 * in a line **bold**, *italic*, `code` and [links](https://…). Pure (unit-tested in Node).
 */

export type Inline =
  | { t: "text"; text: string }
  | { t: "strong"; children: Inline[] }
  | { t: "em"; children: Inline[] }
  | { t: "code"; text: string }
  /** `url` is set only for http, https and mailto addresses. */
  | { t: "link"; children: Inline[]; url: string };

export type Block =
  | { t: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; inline: Inline[] }
  | { t: "paragraph"; inline: Inline[] }
  | { t: "list"; ordered: boolean; items: Inline[][] }
  | { t: "quote"; inline: Inline[] }
  | { t: "code"; lang: string; text: string }
  | { t: "rule" };

/** A paragraph longer than this is shown as it is, so odd text can't make parsing slow. */
const MAX_INLINE = 20_000;
const MAX_DEPTH = 6;
const SAFE_URL = /^(https?:\/\/|mailto:)[^\s<>"'`\\]+$/i;

const text = (value: string): Inline => ({ t: "text", text: value });

function pushText(out: Inline[], value: string) {
  if (value === "") return;
  const last = out[out.length - 1];
  if (last && last.t === "text") last.text += value;
  else out.push(text(value));
}

/** The index of `close` at or after `from` (not an escaped one), or -1. */
function find(source: string, close: string, from: number): number {
  for (let i = source.indexOf(close, from); i !== -1; i = source.indexOf(close, i + 1)) {
    if (source[i - 1] !== "\\") return i;
  }
  return -1;
}

/** The `)` that closes an address starting at `from`, allowing pairs of parentheses inside it. */
function closingParen(source: string, from: number): number {
  let open = 0;
  for (let i = from; i < source.length; i++) {
    const ch = source[i];
    if (ch === "(") open += 1;
    else if (ch === ")") {
      if (open === 0) return i;
      open -= 1;
    }
  }
  return -1;
}

export function parseInline(source: string, depth = 0): Inline[] {
  if (source.length > MAX_INLINE || depth > MAX_DEPTH) return [text(source)];
  const out: Inline[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? "";
    const rest = source.slice(i);
    if (ch === "\\" && i + 1 < source.length && /[\\`*_[\]()#>!-]/.test(source[i + 1] ?? "")) {
      pushText(out, source[i + 1] ?? "");
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = source.indexOf("`", i + 1);
      if (end > i + 1) {
        out.push({ t: "code", text: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (rest.startsWith("**") || rest.startsWith("__")) {
      const mark = rest.slice(0, 2);
      let end = find(source, mark, i + 2);
      // In `***x***` the closing run's last two marks close the bold.
      while (end !== -1 && source[end + 2] === mark[0]) end += 1;
      if (end > i + 2) {
        out.push({ t: "strong", children: parseInline(source.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }
    if (ch === "*" || (ch === "_" && !/[A-Za-z0-9]/.test(source[i - 1] ?? " "))) {
      const end = find(source, ch, i + 1);
      const inner = end === -1 ? "" : source.slice(i + 1, end);
      if (end > i + 1 && !/^\s|\s$/.test(inner)) {
        out.push({ t: "em", children: parseInline(inner, depth + 1) });
        i = end + 1;
        continue;
      }
    }
    if (ch === "[" || (ch === "!" && source[i + 1] === "[")) {
      const image = ch === "!";
      const open = image ? i + 1 : i;
      const closeLabel = find(source, "]", open + 1);
      if (closeLabel !== -1 && source[closeLabel + 1] === "(") {
        const closeUrl = closingParen(source, closeLabel + 2);
        if (closeUrl !== -1) {
          const label = source.slice(open + 1, closeLabel);
          const url = source.slice(closeLabel + 2, closeUrl).trim();
          const children = parseInline(label, depth + 1);
          if (image) {
            // An image is never loaded: its description stands for it.
            out.push({ t: "em", children: children.length > 0 ? children : [text("image")] });
          } else if (SAFE_URL.test(url)) {
            out.push({ t: "link", children, url });
          } else {
            // Not an address we show as one (javascript:, data:, a path): just the words.
            out.push(...children);
          }
          i = closeUrl + 1;
          continue;
        }
      }
    }
    pushText(out, ch);
    i += 1;
  }
  return out;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s{0,3}[-*+]\s+(.*)$/;
const NUMBERED = /^\s{0,3}\d{1,9}[.)]\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s{0,3}(```+|~~~+)\s*([\w+-]*)\s*$/;

/** The Markdown of a cell as blocks. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1] ?? "```";
      const body: string[] = [];
      i += 1;
      // An unclosed fence runs to the end, as it does everywhere else.
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(marker)) {
        body.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      blocks.push({ t: "code", lang: fence[2] ?? "", text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min((heading[1] ?? "#").length, 6) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ t: "heading", level, inline: parseInline(heading[2] ?? "") });
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ t: "rule" });
      i += 1;
      continue;
    }
    const kind = BULLET.test(line) ? "bullet" : NUMBERED.test(line) ? "numbered" : null;
    if (kind) {
      const pattern = kind === "bullet" ? BULLET : NUMBERED;
      const items: Inline[][] = [];
      while (i < lines.length) {
        const match = pattern.exec(lines[i] ?? "");
        if (!match || RULE.test(lines[i] ?? "")) break;
        let item = match[1] ?? "";
        i += 1;
        // A following indented line continues the item.
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i] ?? "") &&
          !pattern.test(lines[i] ?? "")
        ) {
          item += ` ${(lines[i] ?? "").trim()}`;
          i += 1;
        }
        items.push(parseInline(item));
      }
      blocks.push({ t: "list", ordered: kind === "numbered", items });
      continue;
    }
    if (line.trimStart().startsWith(">")) {
      const quoted: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trimStart().startsWith(">")) {
        quoted.push((lines[i] ?? "").trimStart().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ t: "quote", inline: parseInline(quoted.join(" ")) });
      continue;
    }
    // A paragraph runs to the next blank line or the start of another block.
    const para: string[] = [];
    while (i < lines.length) {
      const next = lines[i] ?? "";
      if (
        next.trim() === "" ||
        FENCE.test(next) ||
        HEADING.test(next) ||
        RULE.test(next) ||
        BULLET.test(next) ||
        NUMBERED.test(next) ||
        next.trimStart().startsWith(">")
      ) {
        if (para.length > 0) break;
      }
      para.push(next.trim());
      i += 1;
    }
    blocks.push({ t: "paragraph", inline: parseInline(para.join(" ")) });
  }
  return blocks;
}
