/**
 * A pretend data comparison, for the in-browser mock: it reads rows at a steady pace and finds
 * the same few differences every time (some changed rows, some on one side only), so progress,
 * results and Stop can be tried. A table named `nokey` has no primary key.
 */
import type { DataCompareRequest, DataCompareStatus, Difference, DifferenceKind } from "@/bindings";
import { appError } from "@/dev/mockSupport";

/** Milliseconds the whole comparison takes. */
const DURATION = 3_000;
const SOURCE_ROWS = 2_400;
const TARGET_ROWS = 2_388;

interface MockCompare {
  startedAt: number;
  cancelledAt: number | null;
  request: DataCompareRequest;
}

const compares = new Map<string, MockCompare>();

export function startMockDataCompare(request: DataCompareRequest): string {
  for (const table of [request.source.table, request.target.table]) {
    if (table === "nokey" || table === "event_log")
      throw appError("VALIDATION", `public.${table} has no primary key.`);
  }
  const id = crypto.randomUUID();
  compares.set(id, { startedAt: Date.now(), cancelledAt: null, request });
  return id;
}

export function cancelMockDataCompare(id: string): boolean {
  const compare = compares.get(id);
  if (!compare) return false;
  compare.cancelledAt ??= Date.now();
  return true;
}

/** The kind of difference at every so many rows, in key order. */
function kindAt(key: number): DifferenceKind | null {
  if (key % 160 === 3) return "onlySource";
  if (key % 41 === 0) return "changed";
  if (key > SOURCE_ROWS && key % 4 === 0) return "onlyTarget";
  return null;
}

function cells(request: DataCompareRequest, key: number, side: "source" | "target") {
  return request.columns.map((column, i) =>
    i === 0 && side === "target" ? `${column}-${key} (edited)` : `${column}-${key}`,
  );
}

export function mockDataCompareStatus(id: string): DataCompareStatus {
  const compare = compares.get(id);
  if (!compare) throw appError("NOT_FOUND", `data compare ${id} not found`);
  const { request } = compare;
  const now = compare.cancelledAt ?? Date.now();
  const share = Math.min(1, (now - compare.startedAt) / DURATION);
  const finished = share >= 1;
  const through = Math.floor(share * (SOURCE_ROWS + 12));
  const counts = { onlySource: 0, onlyTarget: 0, changed: 0, same: 0 };
  const differences: Difference[] = [];
  for (let key = 1; key <= through; key++) {
    const kind = kindAt(key);
    if (kind === null) {
      counts.same += 1;
      continue;
    }
    counts[kind] += 1;
    // Values are read once the merge is over.
    differences.push({
      kind,
      key: [String(key)],
      source: finished && kind !== "onlyTarget" ? cells(request, key, "source") : null,
      target: finished && kind !== "onlySource" ? cells(request, key, "target") : null,
    });
  }
  const status: DataCompareStatus = {
    state: finished ? "done" : "running",
    keyColumns: request.key,
    columns: request.columns,
    sourceRead: Math.min(SOURCE_ROWS, through),
    targetRead: Math.min(TARGET_ROWS, through),
    ...counts,
    differences: differences.slice(0, request.maxDifferences ?? 1_000),
    moreDifferences: Math.max(0, differences.length - (request.maxDifferences ?? 1_000)),
    stoppedAt: null,
    error: null,
  };
  if (compare.cancelledAt !== null && !finished) return { ...status, state: "cancelled" };
  return status;
}
