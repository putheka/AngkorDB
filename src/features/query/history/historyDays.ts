import type { HistoryEntry } from "../../../bindings.ts";

/** A line of the list: the day, or a statement that ran on it. */
export type HistoryLine =
  { kind: "day"; key: string; label: string } | { kind: "entry"; key: string; entry: HistoryEntry };

const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/** `Today`, `Yesterday`, `Tuesday, December 29`, with the year when it is another one. */
export function dayLabel(ms: number, now: number): string {
  // Rounded: a day is 23 or 25 hours long when the clocks change.
  const days = Math.round((midnight(now) - midnight(ms)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const thisYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Date(ms).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(thisYear ? {} : { year: "numeric" }),
  });
}

/** The entries (newest first) with a heading for each day. */
export function historyLines(entries: readonly HistoryEntry[], now: number): HistoryLine[] {
  const lines: HistoryLine[] = [];
  let last: string | null = null;
  for (const entry of entries) {
    const label = dayLabel(entry.ranAt ?? 0, now);
    if (label !== last) {
      lines.push({ kind: "day", key: `day:${label}`, label });
      last = label;
    }
    lines.push({ kind: "entry", key: `entry:${entry.id}`, entry });
  }
  return lines;
}

/** `1 row`, `205 rows changed`, `10,000+ rows`; nothing when the statement is not about rows. */
export function rowsText(entry: Pick<HistoryEntry, "rows" | "moreRows" | "changes">): string {
  if (entry.rows === null) return "";
  const count = `${entry.rows.toLocaleString("en-US")}${entry.moreRows ? "+" : ""}`;
  const noun = entry.rows === 1 && !entry.moreRows ? "row" : "rows";
  return `${count} ${noun}${entry.changes ? " changed" : ""}`;
}
