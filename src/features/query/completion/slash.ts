/** `/name` writes a saved query (ANG-202). Pure (unit-tested in Node). */
import type { SavedQuery } from "../../../bindings.ts";
import { cutText } from "../../../lib/cutText.ts";

/**
 * Where a `/name` that is being typed starts, or `null`. A slash is also a division and the start
 * of a comment, so it only counts where a statement or a subquery can begin.
 */
export function slashAt(text: string, pos: number): number | null {
  const line = text.slice(text.lastIndexOf("\n", pos - 1) + 1, pos);
  const found = /\/(?:[^\s/*][^/*]*)?$/.exec(line);
  if (!found) return null;
  const from = pos - found[0].length;
  const before = text.slice(0, from).trimEnd();
  return before === "" || /[;(]$/.test(before) ? from : null;
}

/** The query as it is written into the text at `from`. In parentheses it has no `;`. */
export function textFor(sql: string, text: string, from: number): string {
  const inside = text.slice(0, from).trimEnd().endsWith("(");
  return inside ? sql.trim().replace(/[\s;]+$/, "") : sql.trim();
}

export interface SlashOption {
  label: string;
  folder: string;
  note: string;
  sql: string;
}

export const slashOptions = (saved: readonly SavedQuery[]): SlashOption[] =>
  saved.map(({ name, folder, description, sql }) => ({
    label: `/${name}`,
    folder,
    note: description || cutText(sql, 400),
    sql,
  }));
