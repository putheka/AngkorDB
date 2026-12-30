/**
 * What closing something would lose, what to do with each part, and in which order. Pure; no alias
 * imports (unit-tested in Node).
 */

export type LossKind = "rows" | "structure" | "notebook" | "transaction" | "diagram" | "job";

/** One thing that would be lost: the edits of a table, a notebook, an open transaction, … */
export interface Loss {
  id: string;
  kind: LossKind;
  tabId: string;
  /** What its tab is called. */
  title: string;
  /** "2 edits in 1 row" */
  detail: string;
  /** It can be saved from here. A failed transaction and a diagram can't. */
  canKeep: boolean;
}

export type Choice = "keep" | "drop";
/** The choice for each loss, by id. */
export type Choices = Readonly<Record<string, Choice>>;

/** Save whatever can be saved, until told otherwise. */
export const defaultChoices = (losses: readonly Loss[]): Choices =>
  Object.fromEntries(losses.map((l) => [l.id, l.canKeep ? "keep" : "drop"]));

/** Throw everything away. */
export const dropAll = (losses: readonly Loss[]): Choices =>
  Object.fromEntries(losses.map((l) => [l.id, "drop"]));

export const wordsFor = (kind: LossKind): Record<Choice, string> =>
  kind === "transaction"
    ? { keep: "Commit", drop: "Roll back" }
    : { keep: "Save", drop: kind === "job" ? "Stop" : "Discard" };

/** The losses of each tab together, tabs in the order they came. */
export function byTab(losses: readonly Loss[]): { tabId: string; title: string; losses: Loss[] }[] {
  const groups = new Map<string, { tabId: string; title: string; losses: Loss[] }>();
  for (const loss of losses) {
    const group = groups.get(loss.tabId);
    if (group) group.losses.push(loss);
    else groups.set(loss.tabId, { tabId: loss.tabId, title: loss.title, losses: [loss] });
  }
  return [...groups.values()];
}

export interface Step {
  loss: Loss;
  choice: Choice;
}

/**
 * What to do, in order:
 *
 * 1. Notebooks are saved: their file picker can still be cancelled, with nothing else done yet.
 * 2. Transactions end. One of them may hold locks that saving a table would wait for.
 * 3. Rows, then structure: the edits of rows name columns that the structure may rename or drop.
 * 4. What is thrown away or stopped goes last, when everything that could fail has worked.
 */
export function stepsOf(losses: readonly Loss[], choices: Choices): Step[] {
  const rank = ({ loss, choice }: Step): number => {
    if (loss.kind === "transaction") return choice === "keep" ? 1 : 2;
    if (choice === "drop") return 5;
    return loss.kind === "notebook" ? 0 : loss.kind === "rows" ? 3 : 4;
  };
  return losses
    .map((loss): Step => ({ loss, choice: loss.canKeep ? (choices[loss.id] ?? "keep") : "drop" }))
    .sort((a, b) => rank(a) - rank(b));
}

/** `close this tab` is `close` on a button. */
const short = (verb: string) => verb.replace(/ (this|these) .*$| (database|connection)$/, "");

/** What the main button will do: "Save all and close", "Save 2, discard 1 and quit". */
export function mainLabel(losses: readonly Loss[], choices: Choices, verb: string): string {
  const steps = stepsOf(losses, choices);
  const work = steps.filter((s) => s.loss.kind !== "job");
  const words = wordsFor(work.every((s) => s.loss.kind === "transaction") ? "transaction" : "rows");
  const kept = work.filter((s) => s.choice === "keep").length;
  const parts = (
    [
      [words.keep, kept],
      [words.drop, work.length - kept],
      [wordsFor("job").drop, steps.length - work.length],
    ] as const
  ).filter(([, count]) => count > 0);
  const [only] = parts;
  const what =
    only && parts.length === 1
      ? `${only[0]}${only[1] > 1 ? " all" : ""}`
      : parts.map(([word, count], i) => `${i > 0 ? word.toLowerCase() : word} ${count}`).join(", ");
  return `${what} and ${short(verb)}`;
}

/** The words of the button that throws everything away. */
export const dropLabel = (losses: readonly Loss[]): string => {
  const { drop } = wordsFor(losses.every((l) => l.kind === "transaction") ? "transaction" : "rows");
  return losses.length > 1 ? `${drop} all` : drop;
};
