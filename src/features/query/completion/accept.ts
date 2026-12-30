/**
 * What Return does while the list is open (ANG-204). It opens by itself, so the first entry was
 * put there by the editor, not chosen: Return may only take it when that is clearly what the
 * person is after. Tab and a click always take what they point at. Pure (unit-tested in Node).
 */
import type { CompletionContext } from "./analyze.ts";

export function returnAccepts(options: {
  /** The person went through the list with the arrow keys. */
  moved: boolean;
  context: CompletionContext;
  /** What the list shows. */
  labels: readonly string[];
}): boolean {
  const { moved, context, labels } = options;
  if (moved) return true;
  if (context.kind === "none" || context.prefix === "") return false;
  // `FROM orders o⏎`: a name of their own, whatever it looks like.
  if (context.kind === "expression" && context.naming) return false;
  // `ORDER BY id⏎`: the word is finished; there is nothing left to complete.
  const typed = context.prefix.replace(/^"/, "").toLowerCase();
  return !labels.some((label) => label.toLowerCase() === typed);
}
