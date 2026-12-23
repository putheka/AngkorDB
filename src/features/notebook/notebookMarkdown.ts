/**
 * A notebook as a Markdown document (ANG-120): text cells as they are, SQL in fenced blocks,
 * results as tables. Pure (unit-tested in Node).
 *
 * The values in a table are the database's, so they are escaped to show as plain text on
 * GitHub: no formatting, no HTML, no way to break out of the table.
 */
import { isStale, type Notebook, type NotebookResult } from "./notebookFile.ts";

/** Rows of a result in the document; the rest is counted. */
export const EXPORT_ROWS = 100;

/** One table cell: shown as the text it is. */
export function escapeCell(value: string): string {
  return (
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/[\\`*_[\]|~#!]/g, (c) => `\\${c}`)
      .replace(/\r\n|\r|\n|\u2028|\u2029/g, "<br>")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
  );
}

/** A line of prose (an error, a note) that must not become structure of its own. */
const oneLine = (text: string): string => escapeCell(text.trim()).replace(/<br>/g, " ");

/** A fence longer than any run of backticks inside `text`. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longest + 1));
}

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/** A text cell; one with a code block left open would swallow the rest, so it is closed. */
function textCell(text: string): string {
  const trimmed = text.trim();
  let open: string | null = null;
  for (const line of trimmed.split(/\r\n|\r|\n/)) {
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (!fence) continue;
    if (open === null) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length) open = null;
  }
  return open === null ? trimmed : `${trimmed}\n${open}`;
}

function resultBlock(result: NotebookResult, stale: boolean): string {
  const parts: string[] = [];
  if (result.error !== null) {
    parts.push(`> **Error:** ${oneLine(result.error)}`);
  } else if (result.columns.length === 0) {
    parts.push(`> ${oneLine(result.message ?? "Done.")}`);
  } else {
    const shown = result.rows.slice(0, EXPORT_ROWS);
    const header = result.columns.map((c) => escapeCell(c) || " ");
    parts.push(
      [
        `| ${header.join(" | ")} |`,
        `| ${header.map(() => "---").join(" | ")} |`,
        ...shown.map(
          (row) =>
            `| ${result.columns
              .map((_, i) => {
                const cell = row[i];
                return cell === null || cell === undefined ? "*NULL*" : escapeCell(cell) || " ";
              })
              .join(" | ")} |`,
        ),
      ].join("\n"),
    );
    const more = Math.max(result.rowCount, result.rows.length) - shown.length;
    if (more > 0) parts.push(`*… ${plural(more, "more row")}*`);
    else if (result.truncated) parts.push("*… more rows than were read*");
  }
  if (stale) parts.push("*This result is from an earlier version of the SQL above.*");
  return parts.join("\n\n");
}

/** The Markdown document of a notebook. */
export function notebookToMarkdown(notebook: Notebook): string {
  const blocks = [`# ${oneLine(notebook.title) || "Untitled"}`];
  for (const cell of notebook.cells) {
    if (cell.kind === "markdown") {
      const text = textCell(cell.text);
      if (text !== "") blocks.push(text);
      continue;
    }
    const sql = cell.text.replace(/\s+$/, "").replace(/^\s*\n/, "");
    if (sql.trim() !== "") {
      const fence = fenceFor(sql);
      blocks.push(`${fence}sql\n${sql}\n${fence}`);
    }
    if (cell.result !== null) blocks.push(resultBlock(cell.result, isStale(cell)));
  }
  return `${blocks.join("\n\n")}\n`;
}

/** "report" → "report.md": the name offered in the save dialog. */
export function markdownFileName(title: string): string {
  // eslint-disable-next-line no-control-regex
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim() || "Untitled";
  return `${name}.md`;
}
