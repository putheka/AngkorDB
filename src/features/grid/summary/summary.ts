/** How the summary of a column is put in words (ANG-177). Pure (unit-tested in Node). */
import type { ColumnSummary, Histogram, NoStatistics } from "../../../bindings.ts";

/** `25%`, and never 0% or 100% for what is not nothing or everything. */
export function percent(share: number): string {
  if (share <= 0) return "0%";
  if (share < 0.01) return "Less than 1%";
  if (share >= 1) return "100%";
  if (share > 0.99) return "More than 99%";
  return `${Math.round(share * 100)}%`;
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/** `1,204`, or `about 1,000,000` for an estimate. */
export const amount = (n: number, exact: boolean) => (exact ? whole(n) : `about ${whole(n)}`);

export function emptyWords(summary: ColumnSummary): string {
  const nullShare = summary.nullShare ?? 0;
  if (nullShare <= 0) return "None";
  return nullShare >= 1 ? "All of them" : percent(nullShare);
}

export function distinctWords(summary: ColumnSummary, exact: boolean): string {
  const { rows, distinct } = summary;
  if (distinct === null) return "Not known";
  const filled = rows === null ? null : rows * (1 - (summary.nullShare ?? 0));
  // Half a row of room: a share of the rows is not a whole number.
  if (filled !== null && filled > 1 && distinct >= filled - 0.5) {
    return exact ? "Every value is different" : "Nearly every value is different";
  }
  return amount(distinct, exact);
}

const DAY = 86_400;

/** The place on the axis in words. Dates without a time zone are shown as they are stored. */
export function placeWords(histogram: Histogram, at: number, timeZone: string | undefined): string {
  if (histogram.kind === "number") {
    const size = Math.max(Math.abs(histogram.from ?? 0), Math.abs(histogram.to ?? 0));
    return at.toLocaleString("en-US", {
      maximumFractionDigits: size >= 1000 ? 0 : size >= 10 ? 1 : 3,
      ...(size >= 1e9 ? { notation: "compact", maximumFractionDigits: 1 } : {}),
    });
  }
  const long = (histogram.to ?? 0) - (histogram.from ?? 0) > 3 * DAY;
  return new Intl.DateTimeFormat("en-US", {
    ...(timeZone ? { timeZone } : {}),
    month: "short",
    day: "numeric",
    ...(long ? { year: "numeric" } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  }).format(new Date(at * 1000));
}

export interface Bar {
  /** Its height, from 0 to 1: the highest is 1. */
  height: number;
  label: string;
}

export function barsOf(histogram: Histogram, timeZone: string | undefined): Bar[] {
  const { from, to } = histogram;
  const bars = histogram.bars.map((share) => share ?? 0);
  const highest = Math.max(...bars, 0);
  const width = ((to ?? 0) - (from ?? 0)) / bars.length;
  const words = (i: number) => placeWords(histogram, (from ?? 0) + width * i, timeZone);
  return bars.map((share, i) => ({
    height: highest > 0 ? share / highest : 0,
    label:
      width === 0
        ? `${words(0)}: ${percent(share)}`
        : `${words(i)} to ${words(i + 1)}: ${percent(share)}`,
  }));
}

/** Why Postgres knows nothing, and that reading the rows would tell. */
export const MISSING: Record<NoStatistics, string> = {
  neverAnalyzed:
    "This table was never analyzed, so PostgreSQL knows nothing about its columns yet.",
  view: "PostgreSQL keeps no statistics about a view.",
  unknown: "PostgreSQL has no statistics about this column, or your role may not see them.",
};
