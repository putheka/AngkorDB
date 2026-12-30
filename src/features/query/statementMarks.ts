/** What the editor's margin says about each statement (ANG-197). Pure (unit-tested in Node). */
import type { StatementResult, StatementSpan } from "../../bindings.ts";
import { formatDuration } from "../../lib/format.ts";
import { summarize } from "./summarize.ts";

/** What became of a statement that was run. It moves along with the text around it. */
export interface StatementMark {
  /** The run it was part of, and which statement of it. */
  run: number;
  index: number;
  /** Its code in the editor, without the comments in front of it. */
  from: number;
  to: number;
  /** What was run. */
  sql: string;
  state: "running" | "done" | "failed";
  /** "20 rows, 57 ms". */
  text: string;
  /** It is of the last run, so its result is still there to go to. */
  latest: boolean;
  /** The text is not what was run any more. */
  edited: boolean;
}

export type Marks = readonly StatementMark[];
export const NO_MARKS: Marks = [];

/** The statement ⌘Return runs with the cursor there. The rule is `script::statement_at`'s. */
export function spanAt(spans: readonly StatementSpan[], cursor: number): StatementSpan | null {
  let previous: StatementSpan | null = null;
  for (const span of spans) {
    if (cursor < span.start) return previous ?? span;
    if (cursor <= span.terminatedEnd) return span;
    previous = span;
  }
  return previous;
}

/** A run starts: `sql`, which is at `base` in the editor and holds `spans`. */
export function startMarks(
  marks: Marks,
  run: number,
  base: number,
  sql: string,
  spans: readonly StatementSpan[],
): Marks {
  const started = spans.map((span, index): StatementMark => ({
    run,
    index,
    from: base + span.code,
    to: base + span.end,
    sql: sql.slice(span.code, span.end),
    state: "running",
    text: "",
    latest: false,
    edited: false,
  }));
  const others = marks.filter((m) => !started.some((s) => m.from < s.to && s.from < m.to));
  return [...others, ...started].sort((a, b) => a.from - b.from);
}

/** The run is over. Statements after a failure were not run, so they get no mark. */
export function finishMarks(
  marks: Marks,
  run: number,
  statements: readonly StatementResult[],
): Marks {
  return marks.flatMap((mark) => {
    if (mark.run !== run) return [mark.latest ? { ...mark, latest: false } : mark];
    const result = statements[mark.index];
    if (!result) return [];
    const { outcome } = result;
    const capped = outcome.kind === "rows" && outcome.truncated ? "first " : "";
    const said = outcome.kind === "error" ? "Failed" : `${capped}${summarize(outcome)}`;
    return [
      {
        ...mark,
        state: outcome.kind === "error" ? ("failed" as const) : ("done" as const),
        text: `${said}, ${formatDuration(result.durationMs)}`,
        latest: true,
      },
    ];
  });
}

/** The run could not happen at all. */
export const dropRun = (marks: Marks, run: number): Marks => marks.filter((m) => m.run !== run);

/** A change of the text: what was at `from`..`to` is gone, or something was put at `from`. */
export interface Change {
  from: number;
  to: number;
}

/** Follow an edit. A change inside a statement grays its mark; one beside it only moves it. */
export function moveMarks(
  marks: Marks,
  changes: readonly Change[],
  map: (position: number, side: -1 | 1) => number,
): Marks {
  if (marks.length === 0) return marks;
  return marks.flatMap((mark) => {
    const from = map(mark.from, 1);
    const to = map(mark.to, -1);
    if (from >= to) return [];
    const inside = changes.some((c) => c.from < mark.to && c.to > mark.from);
    return [{ ...mark, from, to, edited: mark.edited || inside }];
  });
}

/**
 * The text was split again: put each mark on its statement, and say whether that is still what
 * was run (an undo makes it so again). The same array comes back when nothing changed.
 */
export function settleMarks(
  marks: Marks,
  spans: readonly StatementSpan[],
  textOf: (from: number, to: number) => string,
): Marks {
  let changed = false;
  let last: StatementSpan | null = null;
  let at = 0;
  const next = marks.flatMap((mark) => {
    while (at < spans.length && (spans[at]?.end ?? 0) <= mark.from) at++;
    const span = spans[at];
    if (!span || span.start > mark.from) {
      // It is in no statement now: commented out, say.
      if (mark.edited) return [mark];
      changed = true;
      return [{ ...mark, edited: true }];
    }
    if (span === last) {
      // Two statements became one: it keeps the first one's mark.
      changed = true;
      return [];
    }
    last = span;
    const edited = textOf(span.code, span.end) !== mark.sql;
    if (mark.from === span.code && mark.to === span.end && mark.edited === edited) return [mark];
    changed = true;
    return [{ ...mark, from: span.code, to: span.end, edited }];
  });
  return changed ? next : marks;
}

/** The mark of a statement. */
export const markOf = (marks: Marks, span: StatementSpan): StatementMark | null =>
  marks.find((m) => m.from >= span.start && m.from < span.end) ?? null;

/** What a click on a statement's place in the margin does. */
export type MarkAction = "open" | "run" | null;

export function actionOf(mark: StatementMark | null, busy: boolean): MarkAction {
  if (mark?.latest && !mark.edited) return "open";
  return busy ? null : "run";
}

/** The tooltip: what became of it, then what a click does. */
export function describeMark(mark: StatementMark | null, action: MarkAction): string {
  const click =
    action === "open"
      ? "Click to go to its result"
      : action === "run"
        ? mark
          ? "Click to run it again"
          : "Run this statement"
        : "";
  if (!mark) return click;
  if (mark.state === "running") return "Running";
  const said = mark.edited ? `${mark.text} (changed since)` : mark.text;
  return click ? `${said}. ${click}` : said;
}
