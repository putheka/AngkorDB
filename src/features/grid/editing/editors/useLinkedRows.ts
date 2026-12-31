import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { Filter, RowPage } from "@/bindings";
import { likeText } from "@/features/grid/editing/editorRules";
import type { ForeignKeyGroup } from "@/features/grid/foreignKeys";
import { nameColumnOf } from "@/features/grid/linked/linkedRow";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";

const LIMIT = 30;
/** How long the typing rests before the table is searched. */
const REST_MS = 150;

export interface LinkedChoice {
  /** The value of the edited column. */
  key: string;
  /** The whole key: `7, 2` for one of two columns. */
  label: string;
  name: string | null;
  /** What to write, by column of this table: a key can have several. */
  values: Record<string, string | null>;
}

/**
 * Rows of the table a foreign key points at: the ones whose key starts with `typed`, then the
 * ones with it in their name. Before anything is typed: the row it points at now, and the first.
 */
export function useLinkedRows(
  connectionId: string,
  group: ForeignKeyGroup,
  column: string,
  typed: string,
  touched: boolean,
) {
  const [rested, setRested] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => setRested(typed), REST_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const { schema, table, pairs } = group;
  const target = pairs.find((p) => p.column === column)?.target;
  const text = rested.trim();
  const search = useQuery({
    queryKey: ["data", connectionId, "fk-search", schema, table, target, touched, text],
    enabled: target !== undefined,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async (): Promise<LinkedChoice[]> => {
      if (target === undefined) return [];
      const described = await queryClient.fetchQuery({
        queryKey: ["schema", connectionId, "describe", schema, table],
        queryFn: () => commands.describeTable(connectionId, schema, table),
        staleTime: 30_000,
      });
      const name = nameColumnOf(
        described.columns,
        pairs.map((p) => p.target),
      );
      const find = (filters: Filter[]) =>
        commands.fetchRows(connectionId, {
          schema,
          table,
          limit: LIMIT,
          offset: 0,
          sort: [{ column: target, dir: "asc" }],
          filters,
          rawWhere: null,
          anchor: null,
        });
      const like = (inColumn: string, pattern: string) =>
        find([{ column: inColumn, op: "iLike", values: [pattern] }]);
      const pattern = likeText(text);
      const pages: RowPage[] = await Promise.all(
        text === ""
          ? [find([])]
          : touched
            ? [
                like(target, pattern),
                like(target, `${pattern}%`),
                ...(name === null ? [] : [like(name, `%${pattern}%`)]),
              ]
            : [like(target, pattern), find([])],
      );
      const found = new Map<string, LinkedChoice>();
      for (const page of pages) {
        const at = (wanted: string | null) => page.columns.findIndex((c) => c.name === wanted);
        for (const row of page.rows) {
          const values = Object.fromEntries(
            pairs.map((p) => [p.column, row[at(p.target)] ?? null]),
          );
          const id = JSON.stringify(values);
          const key = values[column];
          if (key === null || key === undefined || found.has(id) || found.size >= LIMIT) continue;
          const label = pairs.map((p) => values[p.column] ?? "NULL").join(", ");
          found.set(id, { key, label, name: row[at(name)] ?? null, values });
        }
      }
      return [...found.values()];
    },
  });

  return {
    rows: search.data,
    error: search.error,
    /** The list is for what is in the box now, not for what was there a moment ago. */
    fresh: rested === typed && !search.isFetching && !search.isPlaceholderData,
  };
}
