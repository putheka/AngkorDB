import type { StatementClass, WriteEstimate } from "../../bindings.ts";

/** A statement that changes something, and where it is in what will be sent. */
export interface ChangingStatement {
  script: number;
  start: number;
  text: string;
  missingWhere: boolean;
  /** It throws data away: a drop, a truncate, or a write that can touch every row. */
  ruinous: boolean;
  /** An UPDATE or DELETE: its rows can be estimated. */
  countable: boolean;
}

/** The statements of one script that change data or schema. */
export function changingStatements(
  script: number,
  sql: string,
  classes: readonly StatementClass[],
): ChangingStatement[] {
  return classes
    .filter((s) => s.kind !== "read")
    .map((s) => ({
      script,
      start: s.range.start,
      text: sql.slice(s.range.start, s.range.end),
      missingWhere: s.missingWhere,
      ruinous: s.missingWhere || s.command === "DROP" || s.command === "TRUNCATE",
      countable: s.command === "UPDATE" || s.command === "DELETE",
    }));
}

/**
 * The few statements to show. One without a WHERE is never among the ones left out while there is
 * room, however far down it is. They stay in the order they run.
 */
export function pickShown(all: readonly ChangingStatement[], max: number): ChangingStatement[] {
  const first = [...all.filter((s) => s.missingWhere), ...all.filter((s) => !s.missingWhere)];
  const shown = new Set(first.slice(0, max));
  return all.filter((s) => shown.has(s));
}

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const named = (t: { schema: string; table: string }) =>
  t.schema === "public" ? t.table : `${t.schema}.${t.table}`;

const MAX_CASCADES = 4;

/** What a statement would touch, one sentence each. The numbers are always called estimates. */
export function impactLines(outcome: WriteEstimate["outcome"]): string[] {
  if (outcome.kind === "unknown") {
    return [`Can't estimate the rows. ${outcome.reason}`.trim()];
  }
  const lines = outcome.targets.map((t) => {
    const verb = t.deletes ? "Deletes" : "Changes";
    const rows = number.format(t.rows ?? 0);
    const amount =
      t.total === null
        ? `${rows} ${rows === "1" ? "row" : "rows"}`
        : `${rows} of ${number.format(t.total)} ${number.format(t.total) === "1" ? "row" : "rows"}`;
    return `${verb} about ${amount} in ${named(t)} (estimate)`;
  });
  if (outcome.cascades.length > 0) {
    const names = outcome.cascades.slice(0, MAX_CASCADES).map(named);
    const more = outcome.cascades.length - names.length;
    lines.push(
      `Also deletes the linked rows in ${names.join(", ")}${more > 0 ? ` and ${more} more tables` : ""}`,
    );
  }
  return lines;
}
