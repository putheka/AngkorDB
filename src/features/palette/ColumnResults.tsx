import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import { useRowFocus } from "@/features/grid/rowFocus";
import { useTableViews } from "@/features/grid/tableViews";
import { MAX_ROWS } from "@/features/palette/items";
import { matchColumns, type ColumnItem, type Hit } from "@/features/palette/ranking";
import { useAllObjects } from "@/features/palette/useAllObjects";
import { Highlighted } from "@/features/sidebar/Highlighted";
import { OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { usePaletteStore } from "@/stores/palette";
import { tableTabId, useTabsStore } from "@/stores/tabs";

/** Columns of every table by name. Choosing one opens its table there. */
export function ColumnResults({ connectionId, query }: { connectionId: string; query: string }) {
  const close = usePaletteStore((s) => s.close);
  const { objects } = useAllObjects(connectionId);
  // The names the SQL editor completes: read once, and shared with it.
  const schema = useQuery({
    queryKey: ["schema", connectionId, "completion"],
    queryFn: () => commands.completionSchema(connectionId),
    staleTime: 5 * 60_000,
  });
  const front = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeId));

  const columns = useMemo(
    () =>
      (schema.data?.tables ?? []).flatMap((table) =>
        table.columns.map((column): ColumnItem => ({
          kind: "column",
          label: column.name,
          schema: table.schema,
          table: table.name,
          typeName: column.typeName,
        })),
      ),
    [schema.data],
  );
  const hits = useMemo((): Hit<ColumnItem>[] => {
    if (query.trim() !== "") return matchColumns(columns, query, MAX_ROWS);
    // Nothing typed: the table in front, where a column is most often looked for.
    return columns
      .filter((c) => front?.kind === "table" && c.schema === front.schema && c.table === front.name)
      .map((item) => ({ item, indices: [], score: 0 }));
  }, [columns, query, front]);

  if (schema.isPending) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>;
  }
  if (schema.data === undefined) {
    return (
      <p role="alert" className="px-3 py-6 text-center text-sm text-destructive">
        {errorMessage(schema.error)}
      </p>
    );
  }
  if (hits.length === 0) {
    return (
      <CommandEmpty>
        {query.trim() === "" ? "Type a column’s name, or table.column." : "No column matches."}
      </CommandEmpty>
    );
  }

  const choose = ({ schema: inSchema, table, label }: ColumnItem) => {
    const object = objects.find((o) => o.schema === inSchema && o.name === table);
    close();
    const id = tableTabId(inSchema, table);
    useTableViews.getState().update(id, { mode: "data" });
    useTabsStore
      .getState()
      .openTable({ schema: inSchema, name: table, kind: object?.kind ?? "table" }, true);
    useRowFocus.getState().request(id, label);
  };

  const kinds = new Map(objects.map((o) => [`${o.schema}.${o.name}`, o.kind]));
  return (
    <CommandGroup heading={query.trim() === "" ? `Columns of ${hits[0]?.item.table}` : "Columns"}>
      {hits.map((hit) => {
        const { item } = hit;
        const id = `${item.schema}.${item.table}`;
        const Icon = OBJECT_ICONS[kinds.get(id) ?? "table"];
        return (
          <CommandItem
            key={`${id}.${item.label}`}
            value={`column:${id}.${item.label}`}
            onSelect={() => choose(item)}
          >
            <Icon className="text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted-foreground">{item.table}.</span>
              <Highlighted text={item.label} indices={hit.indices} />
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{item.typeName}</span>
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
}
