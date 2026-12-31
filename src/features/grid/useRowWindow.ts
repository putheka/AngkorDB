import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import type { RowPage, RowQuery } from "@/bindings";
import {
  askFor,
  CHUNK,
  extended,
  MOST_ROWS,
  nextRead,
  opened,
  type Read,
  type RowWindow,
  type Stretch,
} from "@/features/grid/rowWindow";
import type { TableView } from "@/features/grid/tableViews";
import { dataKey } from "@/features/grid/useTableData";
import { positionOf } from "@/features/navigation/gridPositions";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { notify } from "@/lib/notify";
import { queryClient } from "@/lib/queryClient";
import type { TableTab } from "@/stores/tabs";

type Source = Omit<RowQuery, "limit" | "offset" | "anchor">;

/** The scroll is let come to rest this long before a place far away is read, in ms. */
const REST_MS = 60;

/** Keeps the rows around what is on screen in the query cache, for one table in one order. */
class RowLoader {
  readonly key: readonly unknown[];
  private wanted: Stretch = { from: 0, to: CHUNK / 2 };
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly connectionId: string,
    private readonly source: Source,
    /** Under which the grid keeps its place. */
    private readonly placeKey: string,
  ) {
    this.key = [...dataKey(connectionId), "rows", "scroll", source];
  }

  private held = () => queryClient.getQueryData<RowWindow>(this.key);

  private async read(held: RowWindow | undefined, start: number, limit: number) {
    const { offset, anchor } = askFor(held, start, limit);
    const began = performance.now();
    const query: RowQuery = { ...this.source, limit, offset, anchor };
    const page: RowPage = await commands.fetchRows(this.connectionId, query);
    return { page, anchor, ms: performance.now() - began };
  }

  /** The last rows, for which it has to be known how many there are. */
  private async last(held: RowWindow | undefined, reads: number): Promise<RowWindow> {
    const { schema, table, filters, rawWhere } = this.source;
    const counted = await commands.countRows(
      this.connectionId,
      schema,
      table,
      filters,
      rawWhere,
      true,
    );
    const total = counted.count ?? 0;
    const start = Math.max(0, Math.floor((total - 1) / CHUNK) * CHUNK - CHUNK);
    const known = held && { ...held, total };
    const { page, anchor, ms } = await this.read(known, start, Math.max(1, total - start));
    return opened(page, start, anchor, { reads, total, ms });
  }

  /** The rows that are held, read again; at first, those where one was the last time. */
  load = async (): Promise<RowWindow> => {
    const held = this.held();
    const left = Math.floor((positionOf(this.placeKey)?.top ?? 0) / CHUNK) * CHUNK;
    const start = held?.start ?? Math.max(0, left - CHUNK);
    const reads = (held?.reads ?? 0) + 1;
    const rows = held?.rows.length ?? left + CHUNK - start;
    const limit = Math.max(CHUNK, Math.ceil(rows / CHUNK) * CHUNK);
    const { page, anchor, ms } = await this.read(held, start, Math.min(limit, MOST_ROWS + CHUNK));
    // So many were deleted that there is nothing here any more.
    if (page.rows.length === 0 && start > 0) return this.last(undefined, reads);
    return opened(page, start, anchor, { reads, total: null, ms });
  };

  /** These rows are looked at: have them, and those around them. */
  want(wanted: Stretch) {
    this.wanted = wanted;
    this.follow();
  }

  /** Read what is missing around what is looked at, one read after the other. */
  follow = () => {
    clearTimeout(this.timer);
    if (this.busy || queryClient.getQueryState(this.key)?.fetchStatus === "fetching") return;
    const held = this.held();
    const next = held && nextRead(held, this.wanted);
    if (!next) return;
    if (next.kind === "jump") {
      this.timer = setTimeout(() => {
        const now = this.held();
        const still = now && !this.busy && nextRead(now, this.wanted);
        if (still) void this.fill(now, still);
      }, REST_MS);
    } else void this.fill(held, next);
  };

  private async fill(held: RowWindow, next: Read) {
    this.busy = true;
    let filled = false;
    try {
      const { page, anchor, ms } = await this.read(held, next.start, next.limit);
      let found: RowWindow;
      if (next.kind !== "jump") found = extended(held, page, next, this.wanted);
      else if (page.rows.length === 0) found = await this.last(held, held.reads);
      else found = opened(page, next.start, anchor, { reads: held.reads, total: held.total, ms });
      // Not over rows that were read again meanwhile.
      if (this.held() === held) queryClient.setQueryData(this.key, found);
      filled = true;
    } catch (error) {
      notify("The next rows could not be read", {
        id: "rows",
        failed: true,
        description: errorMessage(error),
      });
    } finally {
      this.busy = false;
    }
    // After a failure the next scroll asks again.
    if (filled) this.follow();
  }

  /** Go to the end: resolves with the number of rows there are. */
  async toEnd(): Promise<number> {
    const held = this.held();
    const found =
      held && held.total !== null && held.start + held.rows.length >= held.total
        ? held
        : await this.last(held, held?.reads ?? 0);
    const total = found.total ?? 0;
    this.wanted = { from: Math.max(0, total - CHUNK / 4), to: total };
    queryClient.setQueryData(this.key, found);
    return total;
  }

  stop = () => clearTimeout(this.timer);
}

export type { RowLoader };

/** The rows of a table around what is on screen, for one that is scrolled without pages. */
export function useRowWindow(
  connectionId: string,
  tab: TableTab,
  view: TableView,
  placeKey: string,
  enabled: boolean,
) {
  const { schema, name } = tab;
  const { filters, rawWhere } = view.filter.applied;
  const loader = useMemo(
    () =>
      new RowLoader(
        connectionId,
        { schema, table: name, sort: view.sort, filters, rawWhere },
        placeKey,
      ),
    [connectionId, schema, name, view.sort, filters, rawWhere, placeKey],
  );
  const query = useQuery({
    queryKey: loader.key,
    queryFn: loader.load,
    enabled,
    placeholderData: keepPreviousData,
    // Comparing thousands of rows one by one costs more than it saves.
    structuralSharing: false,
  });
  const { data, isFetching, isPlaceholderData } = query;
  useEffect(() => {
    if (enabled && data && !isFetching && !isPlaceholderData) loader.follow();
  }, [enabled, loader, data, isFetching, isPlaceholderData]);
  useEffect(() => loader.stop, [loader]);
  return { query, loader };
}
