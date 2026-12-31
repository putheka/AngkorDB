/**
 * A pretend search for a value, for the in-browser mock: it walks the tables of the schema at a
 * steady pace, so progress, results while it runs, Stop and a slow table can all be tried.
 * Finds a few things for a few values: `dara` (text), `1` (a number) and `slow` (a timeout).
 */
import type { TableMatch, ValueSearchRequest, ValueSearchStatus } from "@/bindings";
import { mockSchemaDiagram } from "@/dev/mockSchema";
import { appError } from "@/dev/mockSupport";

/** Milliseconds a table takes. */
const PER_TABLE = 250;

interface MockSearch {
  startedAt: number;
  cancelledAt: number | null;
  request: ValueSearchRequest;
  tables: string[];
}

const searches = new Map<string, MockSearch>();

export function startMockValueSearch(request: ValueSearchRequest): string {
  if (request.value.trim() === "") throw appError("VALIDATION", "Type a value to look for.");
  const diagram = mockSchemaDiagram(request.schema);
  const tables = diagram.tables
    .filter((t) => t.kind !== "view" && t.kind !== "foreignTable")
    .map((t) => t.name)
    .filter((name) => request.tables.length === 0 || request.tables.includes(name));
  const id = crypto.randomUUID();
  searches.set(id, { startedAt: Date.now(), cancelledAt: null, request, tables });
  return id;
}

export function cancelMockValueSearch(id: string): boolean {
  const search = searches.get(id);
  if (!search) return false;
  search.cancelledAt ??= Date.now();
  return true;
}

const ABOUT = [
  { column: "status", value: "paid" },
  { column: "total", value: "12.50" },
];

function matchFor(request: ValueSearchRequest, table: string): TableMatch | null {
  const value = request.value.trim().toLowerCase();
  const base = { schema: request.schema, table, more: false };
  if (value.includes("dara") && table === "users") {
    return {
      ...base,
      keyColumns: ["id"],
      columns: [
        { column: "email", rows: 1 },
        { column: "name", rows: 1 },
      ],
      rows: 1,
      sample: [
        {
          key: ["1"],
          cells: [
            { column: "email", value: "dara@example.com" },
            { column: "name", value: "Dara Sok" },
          ],
          about: [
            { column: "status", value: "active" },
            { column: "created_at", value: "2026-01-01 01:00:00+00" },
          ],
        },
      ],
    };
  }
  if (value === "1" && table === "orders") {
    return {
      ...base,
      keyColumns: ["id"],
      columns: [
        { column: "id", rows: 1 },
        { column: "user_id", rows: 5 },
      ],
      rows: 6,
      sample: [
        { key: ["1"], cells: [{ column: "id", value: "1" }], about: ABOUT },
        { key: ["16"], cells: [{ column: "user_id", value: "1" }], about: ABOUT },
      ],
    };
  }
  if (value === "1" && table === "users") {
    return {
      ...base,
      keyColumns: ["id"],
      columns: [{ column: "id", rows: 1 }],
      rows: 1,
      sample: [{ key: ["1"], cells: [{ column: "id", value: "1" }], about: ABOUT }],
    };
  }
  if (value === "x" && table === "wide_table") {
    return {
      ...base,
      keyColumns: [],
      columns: [{ column: "col_01", rows: 1_000 }],
      rows: 1_000,
      more: true,
      sample: [{ key: [], cells: [{ column: "col_01", value: "x" }], about: [] }],
    };
  }
  return null;
}

export function mockValueSearchStatus(id: string): ValueSearchStatus {
  const search = searches.get(id);
  if (!search) throw appError("NOT_FOUND", `value search ${id} not found`);
  const now = search.cancelledAt ?? Date.now();
  const total = search.tables.length;
  const done = Math.min(total, Math.floor((now - search.startedAt) / PER_TABLE));
  const finished = done >= total;
  const slow = search.request.value.trim().toLowerCase() === "slow";
  const searched = search.tables.slice(0, done);
  const status: ValueSearchStatus = {
    state: "running",
    tablesDone: done,
    tablesTotal: total,
    current: finished ? null : `${search.request.schema}.${search.tables[done] ?? ""}`,
    skipped: [{ table: "app_settings", reason: "noColumn" }],
    matches: searched.flatMap((t) => matchFor(search.request, t) ?? []),
    problems: slow
      ? searched
          .filter((t) => t === "metrics_big")
          .map((t) => ({
            schema: search.request.schema,
            table: t,
            timedOut: true,
            message: "canceling statement due to statement timeout",
          }))
      : [],
    error: null,
  };
  if (search.cancelledAt !== null && !finished)
    return { ...status, state: "cancelled", current: null };
  return finished ? { ...status, state: "done", current: null } : status;
}
