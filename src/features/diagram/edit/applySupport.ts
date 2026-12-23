/**
 * The small pure parts of applying the diagram's pending changes (ANG-112): what the approval
 * says, which positions to keep, how a failure reads. Only type imports from aliases
 * (unit-tested in Node).
 */
import { describeChange, type DiagramChange, type Marks } from "./diagramEdits.ts";
import type { Card, Point } from "../layout.ts";
import type { Positions } from "../positions.ts";

/** Changes listed by name in the approval; the rest is a count. */
const LISTED = 8;

/** The lines of the approval: what will change, then what to know before saying yes. */
export function approvalLines(
  changes: readonly DiagramChange[],
  statements: number,
  destructive: boolean,
): string[] {
  const lines = changes.slice(0, LISTED).map(describeChange);
  if (changes.length > LISTED) lines.push(`…and ${changes.length - LISTED} more changes`);
  lines.push(
    `${statements} statement${statements === 1 ? "" : "s"}, run in one transaction: if one fails, nothing changes`,
  );
  if (destructive) lines.push("Dropping a table or column deletes its data for good");
  return lines;
}

/**
 * Where every card stands, to keep it there once the schema is read again: the tables that were
 * added or renamed have their new names by then, so they are kept under them. Dropped tables
 * and the stubs of other schemas are left out.
 */
export function positionsAfterApply(
  now: ReadonlyMap<string, Point>,
  cards: readonly Card[],
  marks: Marks,
): Positions {
  const result: Positions = {};
  for (const card of cards) {
    const at = now.get(card.id);
    if (!at || card.kind === null || marks.tables[card.name]?.state === "dropped") continue;
    result[card.id] = { x: Math.round(at.x), y: Math.round(at.y) };
  }
  return result;
}

/** Which statement stopped the list, for the message under the bar. */
export function failureText(index: number, total: number, message: string): string {
  const reason = message.trim().replace(/[.!]+$/, "");
  return `Statement ${index + 1} of ${total} failed: ${reason}. Nothing was changed.`;
}
