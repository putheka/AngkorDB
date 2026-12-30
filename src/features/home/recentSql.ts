import type { HistoryEntry } from "../../bindings.ts";
import { oneLine } from "../query/history/historyText.ts";

/** The last statements that worked, each one once however often it was run. */
export function recentSql(entries: readonly HistoryEntry[], max: number): HistoryEntry[] {
  const seen = new Set<string>();
  const result: HistoryEntry[] = [];
  for (const entry of entries) {
    const line = oneLine(entry.sql, Infinity).toLowerCase();
    if (!entry.ok || line === "" || seen.has(line)) continue;
    seen.add(line);
    result.push(entry);
    if (result.length === max) break;
  }
  return result;
}
