import { useQueries } from "@tanstack/react-query";

import type { RowQuery } from "@/bindings";
import { Button } from "@/components/ui/button";
import type { TypeKind } from "@/features/grid/columnHeader";
import {
  clearAll,
  conditionText,
  removeCondition,
  withoutEach,
  withRawWhere,
  type FilterState,
} from "@/features/grid/filters";
import { dataKey } from "@/features/grid/useTableData";
import { commands } from "@/lib/ipc";

/** More conditions than this are not tried one by one: each try is a query. */
const MAX_TRIES = 6;
/** Nor are they when the filter itself took this long: each try may read the whole table again. */
const SLOW_MS = 1000;

/** No row passes the filter: say which condition is in the way, and take it off with a click. */
export function NoMatches({
  connectionId,
  schema,
  table,
  filter,
  kindOf,
  queryMs,
  onChange,
}: {
  connectionId: string;
  schema: string;
  table: string;
  filter: FilterState;
  kindOf: (column: string) => TypeKind;
  /** How long finding nothing took; `null` when that is not known. */
  queryMs: number | null;
  onChange: (filter: FilterState) => void;
}) {
  const ways = withoutEach(filter);
  const tries = ways.length > MAX_TRIES || (queryMs ?? 0) > SLOW_MS ? [] : ways;
  // One row is enough to know that there are some.
  const found = useQueries({
    queries: tries.map(({ applied }) => {
      const query: RowQuery = {
        schema,
        table,
        limit: 1,
        offset: 0,
        sort: [],
        filters: applied.filters,
        rawWhere: applied.rawWhere,
        anchor: null,
      };
      return {
        queryKey: [...dataKey(connectionId), "loosen", query],
        queryFn: async () => (await commands.fetchRows(connectionId, query)).rows.length > 0,
      };
    }),
  });
  const culprits = tries.filter((_, i) => found[i]?.data === true);
  const looking = found.some((f) => f.isPending);

  return (
    <div className="absolute inset-x-0 top-20 flex flex-col items-center gap-2 px-6 text-center text-sm">
      <p className="font-medium">No rows match the filter.</p>
      {culprits.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground">
            {culprits.length === 1
              ? "There are some without this one:"
              : "There are some without one of these:"}
          </p>
          <div className="flex flex-wrap justify-center gap-1.5">
            {culprits.map(({ id }) => {
              const draft = filter.drafts.find((d) => d.id === id);
              const name = draft
                ? conditionText(draft, kindOf(draft.column))
                : `WHERE ${filter.applied.rawWhere ?? ""}`;
              return (
                <Button
                  key={id ?? "where"}
                  size="sm"
                  variant="outline"
                  className="max-w-80"
                  onClick={() =>
                    onChange(id === null ? withRawWhere(filter, "") : removeCondition(filter, id))
                  }
                >
                  <span className="truncate">Remove “{name}”</span>
                </Button>
              );
            })}
          </div>
        </>
      ) : (
        !looking && (
          <>
            <p className="text-xs text-muted-foreground">
              {ways.length === 1
                ? "There are none without it either."
                : tries.length === 0
                  ? "One or more of its conditions are in the way."
                  : "More than one condition is in the way."}
            </p>
            <Button size="sm" variant="outline" onClick={() => onChange(clearAll(filter))}>
              Clear the filter
            </Button>
          </>
        )
      )}
    </div>
  );
}
