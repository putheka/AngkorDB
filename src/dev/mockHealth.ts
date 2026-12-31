/**
 * `table_health` for the in-browser mock: `orders` has everything wrong with it, `metrics_big` was
 * never analyzed, and the other tables are fine.
 */
import type { TableHealth } from "@/bindings";
import { mockRowEstimate } from "@/dev/mockSchema";
import { mockTableStructure } from "@/dev/mockStructure";

const DAY = 86_400_000;
const analyzed = new Map<string, number>();

export function mockAnalyze(schema: string, table: string) {
  analyzed.set(`${schema}.${table}`, Date.now());
}

export function mockTableHealth(schema: string, table: string): TableHealth {
  const now = Date.now();
  const at = analyzed.get(`${schema}.${table}`);
  const bad = table === "orders";
  const never = table === "metrics_big" && at === undefined;
  return {
    liveRows: mockRowEstimate(schema, table) ?? 0,
    deadRows: bad ? 48_200 : 0,
    changedSinceAnalyze: bad && at === undefined ? 3400 : 0,
    vacuumedAt: bad ? null : now - 2 * DAY,
    analyzedAt: at ?? (never ? null : now - 40 * DAY),
    neverAnalyzed: never,
    reads: 51_000,
    countingSince: now - 90 * DAY,
    canAnalyze: true,
    indexes: mockTableStructure(schema, table).indexes.map((index) => ({
      name: index.name,
      scans: index.primary ? 510_000 : bad ? 0 : 146,
      needed: index.unique || index.constraint !== null,
    })),
  };
}
