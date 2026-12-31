/**
 * `column_statistics` and `summarize_column` for the in-browser mock. The numbers are counted from
 * the mock rows; `metrics_big` was never analyzed, and counting it takes 3 seconds, to try Stop.
 */
import type { ColumnInfo, ColumnStatistics, ColumnSummary, ExactSummary } from "@/bindings";

const BARS = 20;
const isNumber = (type: string) => /^(bigint|integer|smallint|real|double|numeric)/.test(type);
const isDate = (type: string) => /^(date|timestamp)/.test(type);

export function mockSummary(
  { typeName }: ColumnInfo,
  values: readonly (string | null)[],
): ColumnSummary {
  const rows = values.length;
  const filled = values.filter((v) => v !== null);
  const counts = new Map<string, number>();
  for (const v of filled) counts.set(v, (counts.get(v) ?? 0) + 1);
  const kind = isNumber(typeName) ? "number" : isDate(typeName) ? "date" : null;
  const place = (v: string) => (kind === "date" ? Date.parse(v) / 1000 : Number(v));
  const sorted = [...counts.keys()].sort((a, b) =>
    kind ? place(a) - place(b) : a.localeCompare(b),
  );
  const from = sorted[0];
  const to = sorted[sorted.length - 1];
  let histogram: ColumnSummary["histogram"] = null;
  if (kind && from !== undefined && to !== undefined) {
    const [low, high] = [place(from), place(to)];
    const bars = Array.from({ length: low === high ? 1 : BARS }, () => 0);
    for (const v of filled) {
      const at = Math.min(
        bars.length - 1,
        Math.floor(((place(v) - low) / (high - low || 1)) * BARS),
      );
      bars[at] = (bars[at] ?? 0) + 1 / rows;
    }
    histogram = { kind, from: low, to: high, bars };
  }
  return {
    rows,
    nullShare: rows === 0 ? 0 : 1 - filled.length / rows,
    distinct: counts.size,
    smallest: from ?? null,
    largest: to ?? null,
    common: [...counts]
      .filter(([, n]) => n > 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([text, n]) => ({ text, cut: false, share: n / rows })),
    histogram,
  };
}

export function mockStatistics(
  table: string,
  column: ColumnInfo,
  values: readonly (string | null)[],
): ColumnStatistics {
  if (table === "metrics_big") return { summary: null, missing: "neverAnalyzed", analyzedAt: null };
  if (table === "user_order_totals") return { summary: null, missing: "view", analyzedAt: null };
  return {
    summary: mockSummary(column, values),
    missing: null,
    analyzedAt: Date.now() - 40 * 86_400_000,
  };
}

const stops = new Map<string, () => void>();

export function mockStopSummary(id: string): boolean {
  stops.get(id)?.();
  return stops.delete(id);
}

export async function mockExact(
  id: string,
  table: string,
  summary: () => ColumnSummary,
): Promise<ExactSummary> {
  const stopped = await new Promise<boolean>((done) => {
    stops.set(id, () => done(true));
    setTimeout(() => done(false), table === "metrics_big" ? 3000 : 150);
  });
  stops.delete(id);
  return stopped ? { kind: "stopped" } : { kind: "done", summary: summary() };
}
