import { useQuery } from "@tanstack/react-query";
import { ArrowUpRightIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ForeignKeyGroup } from "@/features/grid/foreignKeys";
import { linkedRow } from "@/features/grid/linked/linkedRow";
import { formatTemporal } from "@/features/grid/temporal";
import { dataKey } from "@/features/grid/useTableData";
import { keyText } from "@/features/shortcuts/keys";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { useGeneral } from "@/stores/general";

/** A row that was looked at is kept this long, or until the data is reloaded or saved. */
const KEPT_MS = 5 * 60_000;

/** The row a foreign key points at: who `user_id = 42` is, without leaving the table. */
export function LinkedRowCard({
  connectionId,
  group,
  label,
  values,
  byKey,
  onOpen,
}: {
  connectionId: string;
  group: ForeignKeyGroup;
  /** `users`, or `billing.invoices`. */
  label: string;
  /** One for each pair of the key. */
  values: string[];
  /** Opened from the keyboard: say which key goes on. */
  byKey: boolean;
  onOpen: () => void;
}) {
  const dateFormat = useGeneral((s) => s.dateFormat);
  const timeZone = useGeneral((s) => s.timeZone);
  const targets = group.pairs.map((p) => p.target);
  const linked = useQuery({
    queryKey: [...dataKey(connectionId), "linked", group.schema, group.table, targets, values],
    queryFn: async () => {
      const page = await commands.fetchRows(connectionId, {
        schema: group.schema,
        table: group.table,
        limit: 1,
        offset: 0,
        sort: [],
        filters: targets.map((column, i) => ({ column, op: "eq", values: [values[i] ?? ""] })),
        rawWhere: null,
        anchor: null,
      });
      const row = page.rows[0];
      return row ? linkedRow(page.columns, row, targets) : null;
    },
    staleTime: KEPT_MS,
    gcTime: KEPT_MS,
    retry: false,
  });
  const key = targets.map((target, i) => `${target} ${values[i] ?? ""}`).join(", ");
  const row = linked.data;

  return (
    <div
      role="group"
      aria-label={`Row of ${label}`}
      className="w-72 rounded-lg bg-popover text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10"
    >
      <div className="flex items-center gap-2 border-b py-1.5 pr-1.5 pl-2.5">
        <p className="min-w-0 flex-1 truncate text-muted-foreground" title={`${label}, ${key}`}>
          {label}, {key}
        </p>
        {row !== null && !linked.isError && (
          <Button type="button" variant="ghost" size="xs" className="shrink-0" onClick={onOpen}>
            Open
            {byKey ? (
              <kbd className="text-2xs opacity-60">{keyText("↩")}</kbd>
            ) : (
              <ArrowUpRightIcon />
            )}
          </Button>
        )}
      </div>
      <div role="status" className="min-h-9 px-2.5 py-2">
        {linked.isPending ? (
          <p className="text-muted-foreground">Looking…</p>
        ) : linked.isError ? (
          <p className="text-danger">{errorMessage(linked.error)}</p>
        ) : !row ? (
          <p>
            There is no such row in {label}. It was removed, or the change here is not saved yet.
          </p>
        ) : (
          <>
            {row.title !== null && (
              <p className="truncate text-sm font-medium" title={row.title}>
                {row.title}
              </p>
            )}
            <dl className="mt-1 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-2 gap-y-0.5">
              {row.fields.map((field) => (
                <div key={field.column} className="contents">
                  <dt className="truncate text-muted-foreground">{field.column}</dt>
                  <dd className="truncate">
                    {field.value === null ? (
                      <span className="text-muted-foreground italic">NULL</span>
                    ) : (
                      formatTemporal(field.value, field.typeName, { dateFormat, timeZone })
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {row.more > 0 && (
              <p className="mt-1.5 text-muted-foreground">
                {row.more} more {row.more === 1 ? "column" : "columns"}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
