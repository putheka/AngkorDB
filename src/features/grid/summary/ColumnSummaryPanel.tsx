import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import type { ColumnSummary, ExactSummary } from "@/bindings";
import { Button } from "@/components/ui/button";
import type { FilterState } from "@/features/grid/filters";
import {
  amount,
  barsOf,
  distinctWords,
  emptyWords,
  MISSING,
  percent,
  placeWords,
} from "@/features/grid/summary/summary";
import { dataKey } from "@/features/grid/useTableData";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { useGeneral } from "@/stores/general";

type Count =
  | { kind: "none" }
  | { kind: "running"; id: string }
  | { kind: "failed"; message: string }
  | { kind: "ended"; result: ExactSummary; filtered: boolean };

/**
 * What is in a column (ANG-177). It opens with what Postgres knows since the last ANALYZE, which
 * costs nothing; every row is read only when asked for, with Stop. Closing it stops that too.
 */
export function ColumnSummaryPanel({
  connectionId,
  schema,
  table,
  column,
  typeName,
  applied,
  onFilter,
}: {
  connectionId: string;
  schema: string;
  table: string;
  column: string;
  typeName: string;
  /** The filter that is on: a count follows it, the statistics can't. */
  applied: FilterState["applied"];
  /** Show only the rows with this value. */
  onFilter: (value: string) => void;
}) {
  const setting = useGeneral((s) => s.timeZone);
  const known = useQuery({
    queryKey: [...dataKey(connectionId), "column-statistics", schema, table, column],
    queryFn: () => commands.columnStatistics(connectionId, schema, table, column),
    retry: false,
  });
  const [count, setCount] = useState<Count>({ kind: "none" });
  /** The count that is running, for Stop and for when this closes. */
  const running = useRef<string | null>(null);
  const stop = () => {
    const id = running.current;
    running.current = null;
    // It may have ended by itself in the meantime: then there is nothing to stop.
    if (id) commands.cancelQuery(connectionId, id).catch(() => undefined);
  };
  const stopLast = useRef(stop);
  useEffect(() => {
    stopLast.current = stop;
  });
  useEffect(() => () => stopLast.current(), []);

  const isFiltered = applied.filters.length > 0 || Boolean(applied.rawWhere?.trim());
  const start = async () => {
    const id = `summary:${crypto.randomUUID()}`;
    running.current = id;
    setCount({ kind: "running", id });
    let next: Count;
    try {
      const { filters, rawWhere } = applied;
      const result = await commands.summarizeColumn(
        connectionId,
        id,
        schema,
        table,
        column,
        filters,
        rawWhere,
      );
      next = { kind: "ended", result, filtered: isFiltered };
    } catch (e) {
      next = { kind: "failed", message: errorMessage(e) };
    }
    if (running.current === id) running.current = null;
    setCount((now) => (now.kind === "running" && now.id === id ? next : now));
  };

  const counted =
    count.kind === "ended" && count.result.kind === "done" ? count.result.summary : null;
  const summary = counted ?? known.data?.summary ?? null;
  const exact = counted !== null;
  const analyzed = known.data?.analyzedAt;
  const missing = known.data?.missing;

  return (
    <div className="flex min-h-0 flex-col gap-3 text-xs">
      <div className="flex items-baseline gap-2">
        <h3 className="truncate text-sm font-medium">{column}</h3>
        <span className="shrink-0 text-muted-foreground">{typeName}</span>
      </div>

      <div role="status" className="text-muted-foreground">
        {known.isPending ? (
          "Looking…"
        ) : counted ? (
          <>
            Counted in {amount(counted.rows ?? 0, true)} {counted.rows === 1 ? "row" : "rows"}
            {count.kind === "ended" && count.filtered && ", with the filter"}.
          </>
        ) : known.isError ? (
          <span className="text-danger">{errorMessage(known.error)}</span>
        ) : missing ? (
          MISSING[missing]
        ) : (
          <>
            An estimate{summary?.rows != null && ` for ${amount(summary.rows, false)} rows`}
            {analyzed != null &&
              `, from the ANALYZE of ${new Date(analyzed).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`}
            .{isFiltered && " It is about the whole table, without the filter."}
          </>
        )}
      </div>

      {summary && summary.rows !== 0 && (
        <Facts
          summary={summary}
          exact={exact}
          timeZone={typeName.endsWith("with time zone") && setting !== "utc" ? undefined : "UTC"}
          onFilter={onFilter}
        />
      )}

      <div className="flex items-center gap-2 border-t pt-2.5">
        {count.kind === "running" ? (
          <>
            <p role="status" className="min-w-0 flex-1 text-muted-foreground">
              Reading the rows, for 30 seconds at most…
            </p>
            <Button type="button" size="xs" variant="outline" onClick={stop}>
              Stop
            </Button>
          </>
        ) : (
          <>
            <p role="status" className="min-w-0 flex-1 text-muted-foreground">
              {count.kind === "failed" ? (
                <span className="text-danger">{count.message}</span>
              ) : count.kind === "ended" && count.result.kind === "timedOut" ? (
                "30 seconds were not enough to read the rows."
              ) : count.kind === "ended" && count.result.kind === "stopped" ? (
                "Stopped."
              ) : (
                !counted && "This reads every row once."
              )}
            </p>
            <Button type="button" size="xs" variant="outline" onClick={() => void start()}>
              {counted ? "Count again" : isFiltered ? "Count the filtered rows" : "Count exactly"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function Facts({
  summary,
  exact,
  timeZone,
  onFilter,
}: {
  summary: ColumnSummary;
  exact: boolean;
  timeZone: string | undefined;
  onFilter: (value: string) => void;
}) {
  const { smallest, largest, common, histogram } = summary;
  const facts: [string, string | null][] = [
    ["Empty (NULL)", emptyWords(summary)],
    ["Different values", distinctWords(summary, exact)],
    ["Smallest", smallest],
    ["Largest", largest],
  ];
  const highest = common[0]?.share ?? 0;
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {facts.map(
          ([name, value]) =>
            value !== null && (
              <div key={name} className="contents">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="truncate text-right tabular-nums select-text" title={value}>
                  {value || "Empty text"}
                </dd>
              </div>
            ),
        )}
      </dl>

      {histogram && histogram.bars.length > 1 && (
        <figure>
          <div
            role="img"
            aria-label={`How the values are spread from ${placeWords(histogram, histogram.from ?? 0, timeZone)} to ${placeWords(histogram, histogram.to ?? 0, timeZone)}`}
            className="flex h-16 items-end gap-0.5 border-b"
          >
            {barsOf(histogram, timeZone).map((bar, i) => (
              // The whole height answers to the pointer, however low the bar is.
              <div key={i} title={bar.label} className="group flex h-full flex-1 items-end">
                <div
                  style={{ height: `${bar.height * 100}%` }}
                  className="w-full rounded-t-xs bg-primary/70 group-hover:bg-primary"
                />
              </div>
            ))}
          </div>
          <figcaption className="mt-1 flex justify-between text-[11px] text-muted-foreground tabular-nums">
            <span>{placeWords(histogram, histogram.from ?? 0, timeZone)}</span>
            <span>{placeWords(histogram, histogram.to ?? 0, timeZone)}</span>
          </figcaption>
        </figure>
      )}

      {common.length > 0 && (
        <section aria-label="Most common values" className="flex flex-col gap-1">
          <h4 className="text-muted-foreground">Most common</h4>
          <ul className="flex flex-col gap-0.5">
            {common.map((value) => {
              const share = value.share ?? 0;
              return (
                <li key={value.text}>
                  <button
                    type="button"
                    disabled={value.cut}
                    title={
                      value.cut
                        ? "This value is too long to filter by"
                        : `Show only the rows with ${value.text || "an empty text"}`
                    }
                    onClick={() => onFilter(value.text)}
                    className="relative flex w-full items-baseline gap-2 overflow-hidden rounded px-1.5 py-1 text-left enabled:hover:bg-accent"
                  >
                    <span
                      aria-hidden
                      style={{ width: `${highest > 0 ? (share / highest) * 100 : 0}%` }}
                      className="absolute inset-y-0 left-0 rounded bg-primary/15"
                    />
                    <span className="relative min-w-0 flex-1 truncate">
                      {value.text || (
                        <span className="text-muted-foreground italic">Empty text</span>
                      )}
                    </span>
                    <span className="relative shrink-0 text-muted-foreground tabular-nums">
                      {percent(share)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
