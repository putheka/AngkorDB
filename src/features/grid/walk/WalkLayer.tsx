import { useQuery } from "@tanstack/react-query";
import { ArrowRightIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { ColumnInfo, RowPage } from "@/bindings";
import { Button } from "@/components/ui/button";
import { ReadField } from "@/features/grid/detail/ReadField";
import { ReferencedBy } from "@/features/grid/detail/ReferencedBy";
import { foreignKeyGroups, groupOf, tableLabel } from "@/features/grid/foreignKeys";
import { linkedRow } from "@/features/grid/linked/linkedRow";
import { dataKey } from "@/features/grid/useTableData";
import { rowBehind, rowOfList, rowsPointingHere, type Stop } from "@/features/grid/walk/walk";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";

/** Rows of a list; the rest are a tab away. */
const LISTED = 50;
/** Values that stand for a row without a name. */
const TOLD = 3;

interface WalkLayerProps {
  connectionId: string;
  stop: Stop;
  /** The schema of the grid's table, to shorten the names of tables in it. */
  home: string;
  /** `behind`: another one is over it. `gone`: it was left with Back, and slides out. */
  state: "current" | "behind" | "gone";
  usedByOpen: boolean;
  onUsedByOpen: (open: boolean) => void;
  onGo: (stop: Stop) => void;
  onBack: () => void;
  onOpenTab: () => void;
}

/**
 * One step of a walk, over the step before: that one stays as it was, with its scroll position
 * and whatever is being typed in it. Rows here are read; editing them is done in their own tab.
 */
export function WalkLayer({ state, onBack, ...rest }: WalkLayerProps) {
  const { connectionId, stop } = rest;
  const box = useRef<HTMLDivElement>(null);
  const current = state === "current";
  // What was clicked to get here can't be used any more: the keys go on from here.
  useEffect(() => {
    if (current) box.current?.focus({ preventScroll: true });
  }, [current]);

  const described = useQuery({
    queryKey: ["schema", connectionId, "describe", stop.schema, stop.table],
    queryFn: () => commands.describeTable(connectionId, stop.schema, stop.table),
  });
  const found = useQuery({
    queryKey: [...dataKey(connectionId), "walk", stop],
    queryFn: () =>
      commands.fetchRows(connectionId, {
        schema: stop.schema,
        table: stop.table,
        limit: stop.kind === "row" ? 1 : LISTED,
        offset: 0,
        sort: [],
        filters: stop.conditions.map(({ column, value }) => ({
          column,
          op: "eq",
          values: [value],
        })),
        rawWhere: null,
        anchor: null,
      }),
    retry: false,
  });
  const error = described.error ?? found.error;
  const label = tableLabel(stop.schema, stop.table, rest.home);

  return (
    <div
      ref={box}
      role="group"
      aria-label={label}
      tabIndex={-1}
      inert={!current}
      data-gone={state === "gone" ? "" : undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }}
      className="absolute inset-0 flex walk-layer flex-col gap-px overflow-y-auto bg-background p-2 outline-none"
    >
      {error ? (
        <p role="alert" className="p-2 text-xs text-danger">
          {errorMessage(error)}
        </p>
      ) : !described.data || !found.data ? (
        <p role="status" className="p-2 text-xs text-muted-foreground">
          Looking…
        </p>
      ) : found.data.rows.length === 0 ? (
        <p role="status" className="p-2 text-xs text-muted-foreground">
          {stop.kind === "row"
            ? `There is no such row in ${label}. It was removed, or the change here is not saved yet.`
            : `No rows in ${label} point here.`}
        </p>
      ) : stop.kind === "row" ? (
        <WalkedRow {...rest} columns={described.data.columns} page={found.data} />
      ) : (
        <WalkedList {...rest} page={found.data} />
      )}
    </div>
  );
}

type Shared = Omit<WalkLayerProps, "state" | "onBack">;

const reader = (page: RowPage, row: readonly (string | null)[] | undefined) => (name: string) =>
  row?.[page.columns.findIndex((c) => c.name === name)] ?? null;

function WalkedRow({
  connectionId,
  stop,
  columns,
  page,
  usedByOpen,
  onUsedByOpen,
  onGo,
}: Shared & { columns: ColumnInfo[]; page: RowPage }) {
  const [showEmpty, setShowEmpty] = useState(false);
  const groups = useMemo(() => foreignKeyGroups(columns), [columns]);
  const incoming = useQuery({
    queryKey: ["schema", connectionId, "incoming", stop.schema, stop.table],
    queryFn: () => commands.listIncomingForeignKeys(connectionId, stop.schema, stop.table),
  });
  const valueOf = reader(page, page.rows[0]);
  const filled = columns.filter((c) => valueOf(c.name) !== null);
  const empty = columns.length - filled.length;

  return (
    <>
      {(showEmpty ? columns : filled).map((column) => {
        const text = valueOf(column.name);
        const group = groupOf(groups, column.name);
        const next = group && rowBehind(group, valueOf);
        return (
          <ReadField
            key={column.name}
            column={column}
            value={text === null ? { kind: "null" } : { kind: "value", text }}
            edited={false}
            follow={next ? { table: next.table, go: () => onGo(next) } : undefined}
          />
        );
      })}
      {empty > 0 && (
        <button
          type="button"
          onClick={() => setShowEmpty(!showEmpty)}
          className="shrink-0 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          {showEmpty
            ? "Hide empty fields"
            : empty === 1
              ? "1 empty field"
              : `${empty} empty fields`}
        </button>
      )}
      <ReferencedBy
        connectionId={connectionId}
        schema={stop.schema}
        incoming={incoming.data ?? []}
        valueOf={valueOf}
        open={usedByOpen}
        onOpenChange={onUsedByOpen}
        onOpen={(fk) => {
          const next = rowsPointingHere(fk, valueOf);
          if (next) onGo(next);
        }}
      />
    </>
  );
}

function WalkedList({ stop, page, onGo, onOpenTab }: Shared & { page: RowPage }) {
  return (
    <>
      <ul className="flex flex-col gap-px">
        {page.rows.map((row, i) => {
          const valueOf = reader(page, row);
          const next = rowOfList(stop, page.identity, valueOf);
          const key = next?.conditions.map((c) => c.value).join(", ") ?? `Row ${i + 1}`;
          const known = [...stop.conditions, ...(next?.conditions ?? [])].map((c) => c.column);
          const about = linkedRow(page.columns, row, known);
          const words =
            about.title ??
            about.fields
              .flatMap((f) => (f.value ? [f.value] : []))
              .slice(0, TOLD)
              .join(", ");
          return (
            <li key={i}>
              <button
                type="button"
                disabled={next === null}
                title={next === null ? "This table has no key to find the row by" : undefined}
                onClick={() => next && onGo(next)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-muted/60 disabled:hover:bg-transparent"
              >
                <span className="shrink-0 tabular-nums">{key}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {words === key ? "" : words}
                </span>
                {next && <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" />}
              </button>
            </li>
          );
        })}
      </ul>
      {page.hasMore && (
        <div className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
          The first {LISTED} rows.
          <Button variant="ghost" size="xs" onClick={onOpenTab}>
            See all in a tab
          </Button>
        </div>
      )}
    </>
  );
}
