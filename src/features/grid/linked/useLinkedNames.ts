import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import type { RowPage } from "@/bindings";
import { groupOf, type ForeignKeyGroup } from "@/features/grid/foreignKeys";
import { keysOf, nameColumnOf } from "@/features/grid/linked/linkedRow";
import { dataKey } from "@/features/grid/useTableData";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";

/** For each column that shows names: what each key on the page is called. */
export type LinkedNames = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** The names of the rows that the columns in `named` point at, asked for once per page. */
export function useLinkedNames(
  connectionId: string,
  groups: readonly ForeignKeyGroup[],
  named: readonly string[],
  page: RowPage | undefined,
): LinkedNames {
  const asks = useMemo(
    () =>
      named.flatMap((column) => {
        const group = groupOf(groups, column);
        const at = page?.columns.findIndex((c) => c.name === column) ?? -1;
        const target = group?.pairs[0]?.target;
        // A key of several columns has no single value to look up.
        if (!group || !page || at === -1 || !target || group.pairs.length > 1) return [];
        return { column, group, target, keys: keysOf(page.rows, at) };
      }),
    [groups, named, page],
  );
  const combine = useCallback(
    (results: UseQueryResult<ReadonlyMap<string, string>>[]): LinkedNames =>
      new Map(asks.map(({ column }, i) => [column, results[i]?.data ?? new Map<string, string>()])),
    [asks],
  );
  return useQueries({
    queries: asks.map(({ group: { schema, table }, target, keys }) => ({
      queryKey: [...dataKey(connectionId), "linked-names", schema, table, target, keys],
      queryFn: async (): Promise<ReadonlyMap<string, string>> => {
        const described = await queryClient.fetchQuery({
          queryKey: ["schema", connectionId, "describe", schema, table],
          queryFn: () => commands.describeTable(connectionId, schema, table),
          staleTime: 30_000,
        });
        const name = nameColumnOf(described.columns, [target]);
        if (name === null || keys.length === 0) return new Map();
        const found = await commands.linkedNames(connectionId, schema, table, target, name, keys);
        return new Map(found.flatMap(([key, text]) => (text ? [[key, text]] : [])));
      },
      staleTime: 60_000,
      retry: false,
    })),
    combine,
  });
}
