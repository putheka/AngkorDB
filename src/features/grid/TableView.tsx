import { useQuery } from "@tanstack/react-query";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { RowCount } from "@/bindings";
import { Button } from "@/components/ui/button";
import { BookmarkNotice } from "@/features/bookmarks/BookmarkNotice";
import { findEverywhere } from "@/features/search/searchTabs";
import { readOnlyBecause } from "@/features/grid/editing/readOnly";
import type { GridEditing, RowTarget } from "@/features/grid/DataGrid";
import { LinkedRowCard } from "@/features/grid/linked/LinkedRowCard";
import { useLinkedNames } from "@/features/grid/linked/useLinkedNames";
import { ColumnSummaryPanel } from "@/features/grid/summary/ColumnSummaryPanel";
import { FindableGrid } from "@/features/grid/find/FindableGrid";
import { RowDetailPanel, type DetailRow } from "@/features/grid/detail/RowDetailPanel";
import {
  foreignKeyColumns,
  foreignKeyGroups,
  groupOf,
  tableLabel,
  type ForeignKeyGroup,
} from "@/features/grid/foreignKeys";
import { openTableWhere } from "@/features/grid/fkNavigation";
import { LoadingBar, TableSkeleton } from "@/features/grid/Loading";
import { spokenRows } from "@/lib/spoken";
import { cn } from "@/lib/utils";
import { CommitError, PendingChip, ReadOnlyBanner } from "@/features/grid/editing/Banners";
import { useWriteApproval } from "@/features/safety/approval";
import { useChangesStore, useTabChanges } from "@/features/grid/editing/changeStore";
import {
  EMPTY_CHANGES,
  addNewRow,
  addNewRows,
  describePending,
  duplicateValues,
  isDeleted,
  keyOf,
  overridesFor,
  removeNewRows,
  revertCell,
  rowRefOf,
  setCell,
  setCells,
  setNewCell,
  summarize,
  toggleDeleted,
  type CellValue,
} from "@/features/grid/editing/changes";
import {
  findProblems,
  problemKey,
  refusalText,
  refusedCells,
  type Problem,
} from "@/features/grid/editing/problems";
import { ReviewDialog } from "@/features/grid/editing/ReviewDialog";
import { useCommitChanges } from "@/features/grid/editing/useCommit";
import { useGenerateDialog } from "@/stores/generateDialog";
import { useImportDialog } from "@/stores/importDialog";
import { typeKind } from "@/features/grid/columnHeader";
import { FilterBar } from "@/features/grid/FilterBar";
import { NoMatches } from "@/features/grid/NoMatches";
import {
  appliedCount,
  clearAll,
  withAlsoWhere,
  withCondition,
  type FilterState,
} from "@/features/grid/filters";
import { GridFooter } from "@/features/grid/GridFooter";
import { RowPosition } from "@/features/grid/RowPosition";
import { rowsToShow } from "@/features/grid/rowWindow";
import { useWholeTable } from "@/features/grid/useWholeTable";
import { useRowWindow } from "@/features/grid/useRowWindow";
import { useRowFocus } from "@/features/grid/rowFocus";
import { useTableLayout } from "@/features/grid/useTableLayout";
import { useTableView } from "@/features/grid/tableViews";
import { notify } from "@/lib/notify";
import { useWelcome } from "@/stores/welcome";
import { useChangedCells } from "@/features/grid/useChangedCells";
import { useRowCount, useTableColumns, useTableRows } from "@/features/grid/useTableData";
import { blockingError, errorDetails, errorMessage } from "@/lib/errors";
import { useShortcut } from "@/features/shortcuts/registry";
import { commands, isAppError } from "@/lib/ipc";
import { lazyNamed } from "@/lib/lazyNamed";
import { useGeneral } from "@/stores/general";
import { useLayoutStore } from "@/stores/layout";
import type { TableTab } from "@/stores/tabs";

const ExportDialog = lazyNamed(() => import("@/features/export/ExportDialog"), "ExportDialog");

/** `count` arrives as null when Postgres reports no number (it can't, but JSON can't say NaN). */
function estimateOf(count: RowCount | undefined) {
  return count && count.count !== null ? { count: count.count, exact: count.exact } : null;
}

/** The contents of a table tab: filter bar, rows page by page with sorting, and the footer. */
export function TableView({ connectionId, tab }: { connectionId: string; tab: TableTab }) {
  const { view, update } = useTableView(tab.id);
  const paged = useGeneral((s) => s.tablePaging === "pages");
  const placeKey = `${connectionId}:${tab.id}:${JSON.stringify([view.sort, paged ? view.page : "scroll", view.filter.applied])}`;
  const pages = useTableRows(connectionId, tab, view, paged);
  const { query: scrolled, loader } = useRowWindow(connectionId, tab, view, placeKey, !paged);
  const rows = paged ? pages : scrolled;
  const held = paged ? undefined : scrolled.data;
  const described = useTableColumns(connectionId, tab);
  // The editor for a new condition is open, for this column if one was named.
  const [adding, setAdding] = useState<{ column: string | null } | null>(null);
  // Which filter the user asked an exact count for. A new filter starts over.
  const [exactFor, setExactFor] = useState<string | null>(null);

  const filter = view.filter;
  const filterCount = appliedCount(filter);
  const appliedKey = JSON.stringify(filter.applied);
  const exact = exactFor === appliedKey;

  const page = paged ? pages.data?.page : held;
  const pageNumber = paged ? view.page : 0;
  const offset = pageNumber * view.pageSize;
  /** The number of the first row that is held: rows of the grid count from the top of the table. */
  const start = held?.start ?? 0;
  // The first page already holds every row: no need to ask for a count.
  const knowsEverything = page !== undefined && pageNumber === 0 && !page.hasMore;
  // A filter has no cheap estimate and `count(*)` scans, so with one the count waits to be asked for.
  const count = useRowCount(
    connectionId,
    tab,
    filter.applied,
    exact,
    page !== undefined && !knowsEverything && (filterCount === 0 || exact),
  );

  const total = knowsEverything
    ? { count: page.rows.length, exact: true }
    : held && held.total !== null
      ? { count: held.total, exact: true }
      : paged && page && !page.hasMore
        ? { count: offset + page.rows.length, exact: true } // last page: now we know
        : estimateOf(count.data);

  // How long the rows on this page took; the footer shows it.
  const queryMs = (paged ? pages.data?.ms : held?.ms) ?? null;

  const { layout, onLayoutChange } = useTableLayout(connectionId, tab, view, update);

  // Staged edits (ANG-22). A table can be edited when its rows can be told apart and the
  // connection allows writes; otherwise the reason is shown instead.
  const changes = useTabChanges(tab.id);
  const {
    mode: safeMode,
    name: connectionName,
    connection,
    approve,
  } = useWriteApproval(connectionId);
  const readOnly = useMemo(
    () => readOnlyBecause(safeMode, tab.objectKind, page?.identity),
    [safeMode, tab.objectKind, page?.identity],
  );
  const leaveReadOnly = () => {
    if (readOnly?.wayOut.to === "safeMode") {
      if (connection) useWelcome.getState().edit(connection, true);
    } else if (readOnly) {
      const section = readOnly.wayOut.to === "definition" ? "ddl" : "columns";
      update({ mode: "structure", section });
    }
  };
  const refs = useMemo(() => (page ? page.rows.map((_, i) => rowRefOf(page, i)) : []), [page]);
  const overrides = useMemo(
    () => (page ? overridesFor(page, refs, changes, start) : new Map()),
    [page, refs, changes, start],
  );
  const deleted = useMemo(
    () => new Set(refs.flatMap((ref, i) => (ref && isDeleted(changes, ref) ? [start + i] : []))),
    [refs, changes, start],
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const commit = useCommitChanges(connectionId, tab, () => setPreviewOpen(false));
  // No edits while writing: the staged copy is dropped when the write is done.
  const writing = commit.isPending;
  const viewKey = JSON.stringify([
    view.sort,
    ...(paged ? [view.page, view.pageSize] : ["scroll"]),
    filter.applied,
  ]);
  const changed = useChangedCells(
    `${connectionId}:${tab.id}:${viewKey}`,
    rows.isPlaceholderData ? undefined : page,
    writing,
    held?.reads,
    start,
  );
  /** A cell of this page as it is now: the staged edit, else what the server sent. */
  const pageValue = useCallback(
    (row: number, name: string): CellValue => {
      const at = page?.columns.findIndex((c) => c.name === name) ?? -1;
      const staged = overrides.get(`${row}:${at}`);
      if (staged) return staged;
      const original = page?.rows[row - start]?.[at] ?? null;
      return original === null ? { kind: "null" } : { kind: "value", text: original };
    },
    [page, start, overrides],
  );
  // What will not be saved the way it is: seen beforehand, and said by the server (ANG-192).
  const problems = useMemo(
    () => findProblems(changes, described.data?.columns ?? []),
    [changes, described.data],
  );
  const refusal = commit.error;
  const refused = useMemo(
    () =>
      isAppError(refusal) && refusal.place
        ? refusedCells(changes, refusal.place, refusalText(refusal))
        : [],
    [changes, refusal],
  );
  /** Where a problem is in the grid; `null` when its row is on another page. */
  const targetOf = useCallback(
    ({ row }: Problem): RowTarget | null => {
      if (row.kind === "new") return row;
      const at = refs.findIndex((ref) => ref !== null && keyOf(ref) === row.key);
      return at === -1 ? null : { kind: "page", row: start + at };
    },
    [refs, start],
  );
  const marks = useMemo(() => {
    const all = new Map<string, string>();
    for (const problem of [...problems, ...refused]) {
      // A value that was not given yet is no mistake; it is only listed in the review.
      const target = problem.sure ? targetOf(problem) : null;
      if (target) all.set(problemKey(target, problem.column), problem.message);
    }
    return all;
  }, [problems, refused, targetOf]);
  const [goTo, setGoTo] = useState<{ target: RowTarget; column: string | null } | null>(null);
  const showProblem = (problem: Problem | undefined) => {
    const target = problem && targetOf(problem);
    if (target) setGoTo({ target, column: problem.column });
  };

  const editing = useMemo<GridEditing | undefined>(() => {
    if (!page || !described.data || readOnly || writing) return undefined;
    const change = useChangesStore.getState().change;
    const refOf = (row: number) => refs[row - start];
    const columns = described.data.columns;
    return {
      connectionId,
      columns,
      overrides,
      newRows: changes.inserts,
      deleted,
      problems: marks,
      onEdit: (target, column, value) => {
        if (target.kind === "new") {
          change(tab.id, (c) => setNewCell(c, target.id, column, value));
          return;
        }
        const ref = refOf(target.row);
        const at = page.columns.findIndex((c) => c.name === column);
        if (!ref || at === -1) return;
        const original = page.rows[target.row - start]?.[at] ?? null;
        change(tab.id, (c) => setCell(c, ref, column, original, value));
      },
      onRevert: (target, column) => {
        if (target.kind === "new") {
          change(tab.id, (c) => setNewCell(c, target.id, column, { kind: "default" }));
          return;
        }
        const ref = refOf(target.row);
        if (ref) change(tab.id, (c) => revertCell(c, keyOf(ref), column));
      },
      onAddRow: () => change(tab.id, (c) => addNewRow(c, { id: crypto.randomUUID(), values: {} })),
      onDuplicate: (targets) =>
        change(tab.id, (c) =>
          targets.reduce((acc, target) => {
            const valueOf = (name: string): CellValue =>
              target.kind === "page"
                ? pageValue(target.row, name)
                : (acc.inserts.find((r) => r.id === target.id)?.values[name] ?? {
                    kind: "default",
                  });
            return addNewRow(acc, {
              id: crypto.randomUUID(),
              values: duplicateValues(columns, valueOf),
            });
          }, c),
        ),
      onPasteRows: (pasted) =>
        change(tab.id, (c) =>
          addNewRows(
            c,
            pasted.map((values) => ({ id: crypto.randomUUID(), values })),
          ),
        ),
      onPasteOver: (pasted) => {
        const at = new Map(page.columns.map((c, i) => [c.name, i]));
        const cells = pasted.flatMap(({ target, values }) => {
          const ref = target.kind === "page" ? refOf(target.row) : undefined;
          if (target.kind !== "page" || !ref) return [];
          return Object.entries(values).map(([column, value]) => ({
            ref,
            column,
            original: page.rows[target.row - start]?.[at.get(column) ?? -1] ?? null,
            value,
          }));
        });
        const created = new Map(
          pasted.flatMap(({ target, values }) =>
            target.kind === "new" ? [[target.id, values] as const] : [],
          ),
        );
        change(tab.id, (c) => ({
          ...setCells(c, cells),
          inserts: c.inserts.map((row) => ({
            ...row,
            values: { ...row.values, ...created.get(row.id) },
          })),
        }));
      },
      onUndo: () => useChangesStore.getState().undo(tab.id),
      onRedo: () => useChangesStore.getState().redo(tab.id),
      onDelete: (targets) => {
        const gone = new Set(targets.flatMap((t) => (t.kind === "new" ? [t.id] : [])));
        const marked = targets.flatMap((t) => (t.kind === "page" ? (refOf(t.row) ?? []) : []));
        change(tab.id, (c) => toggleDeleted(removeNewRows(c, gone), marked));
      },
    };
  }, [
    page,
    start,
    described.data,
    readOnly,
    writing,
    connectionId,
    overrides,
    refs,
    tab.id,
    changes.inserts,
    deleted,
    marks,
    pageValue,
  ]);
  const summary = useMemo(() => summarize(changes), [changes]);

  // The row details panel shows the row the selected cell is in. `activeRow` counts new
  // rows first, the way the grid does.
  const detailOpen = useLayoutStore((s) => s.detailOpen);
  const toggleDetail = useLayoutStore((s) => s.toggleDetail);

  // Foreign keys (ANG-27): outgoing ones from the catalog columns, incoming ones ("referenced
  // by") only when the panel is there to show them.
  const fkGroups = useMemo(
    () => (described.data ? foreignKeyGroups(described.data.columns) : []),
    [described.data],
  );
  const fkColumns = useMemo(() => foreignKeyColumns(fkGroups), [fkGroups]);
  const nameable = useMemo(
    () => foreignKeyColumns(fkGroups.filter((g) => g.pairs.length === 1)),
    [fkGroups],
  );
  const names = useLinkedNames(connectionId, fkGroups, layout.named, page, start);
  const incoming = useQuery({
    queryKey: ["schema", connectionId, "incoming", tab.schema, tab.name],
    queryFn: () => commands.listIncomingForeignKeys(connectionId, tab.schema, tab.name),
    enabled: detailOpen,
  });

  /** What a grid row holds in a column right now, `null` for NULL or an unset new row. */
  const textOf = useCallback(
    (g: number, name: string): string | null => {
      const created = changes.inserts[g];
      const value = created
        ? (created.values[name] ?? { kind: "default" as const })
        : pageValue(g - changes.inserts.length, name);
      return value.kind === "value" ? value.text : null;
    },
    [changes.inserts, pageValue],
  );
  const followGroup = useCallback(
    async (group: ForeignKeyGroup, valueOf: (column: string) => string | null) => {
      const conditions = group.pairs.map((p) => ({ column: p.target, value: valueOf(p.column) }));
      if (conditions.some((c) => c.value === null)) {
        throw new Error("This key is NULL, so it points at no row.");
      }
      await openTableWhere(
        connectionId,
        group.schema,
        group.table,
        conditions.map((c) => ({ column: c.column, value: c.value ?? "" })),
      );
    },
    [connectionId],
  );
  const foreignKeys = useMemo(
    () =>
      fkColumns.size === 0
        ? undefined
        : {
            columns: fkColumns,
            onFollow: async (g: number, column: string) => {
              const group = groupOf(fkGroups, column);
              if (group) await followGroup(group, (name) => textOf(g, name));
            },
            targetOf: (column: string) => groupOf(fkGroups, column)?.table,
            groupOf: (column: string) => groupOf(fkGroups, column),
            pointsSomewhere: (g: number, column: string) =>
              groupOf(fkGroups, column)?.pairs.every((p) => textOf(g, p.column) !== null) ?? false,
            cardFor: (g: number, column: string, byKey: boolean, onOpen: () => void) => {
              const group = groupOf(fkGroups, column);
              const values = group?.pairs.flatMap((p) => textOf(g, p.column) ?? []) ?? [];
              if (!group || values.length < group.pairs.length) return null;
              return (
                <LinkedRowCard
                  key={JSON.stringify([group.constraint, values])}
                  connectionId={connectionId}
                  group={group}
                  label={tableLabel(group.schema, group.table, tab.schema)}
                  values={values}
                  byKey={byKey}
                  onOpen={onOpen}
                />
              );
            },
            nameable,
            names,
          },
    [fkColumns, fkGroups, followGroup, textOf, connectionId, tab.schema, nameable, names],
  );

  const [activeRow, setActiveRow] = useState<number | null>(null);
  const focusRequested = useRowFocus((s) => s.tabId === tab.id);
  const focusColumn = useRowFocus((s) => (s.tabId === tab.id ? s.column : null));
  const clearRowFocus = useRowFocus((s) => s.clear);
  // The row asked for is gone: stop waiting, so a later page doesn't get selected instead.
  const nothingToFocus = focusRequested && !rows.isPlaceholderData && page?.rows.length === 0;
  useEffect(() => {
    if (nothingToFocus) clearRowFocus();
  }, [nothingToFocus, clearRowFocus]);
  const detail = useMemo<{ key: string; target: RowTarget | null; row: DetailRow | null }>(() => {
    const none = { key: "none", target: null, row: null };
    if (!detailOpen || activeRow === null || !page) return none;
    const created = changes.inserts[activeRow];
    if (created) {
      return {
        key: `new:${created.id}`,
        target: { kind: "new", id: created.id },
        row: {
          title: "New row",
          status: "new",
          valueOf: (name) => created.values[name] ?? { kind: "default" },
          isEdited: (name) => created.values[name] !== undefined,
        },
      };
    }
    const row = activeRow - changes.inserts.length;
    if (row < 0 || !page.rows[row - start]) return none;
    const ref = refs[row - start];
    return {
      key: ref ? keyOf(ref) : `row:${row}`,
      target: { kind: "page", row },
      row: {
        title: `Row ${offset + 1 + activeRow}`,
        status: deleted.has(row) ? "deleted" : "normal",
        valueOf: (name) => pageValue(row, name),
        isEdited: (name) => {
          const at = page.columns.findIndex((c) => c.name === name);
          return overrides.has(`${row}:${at}`);
        },
      },
    };
  }, [
    detailOpen,
    activeRow,
    page,
    start,
    changes.inserts,
    refs,
    offset,
    deleted,
    pageValue,
    overrides,
  ]);
  const pending = summary.total;

  // A new edit makes the last failure moot.
  const { mutate: commitNow, reset: resetCommit, isPending: committing } = commit;

  const committingRef = useRef(false);
  useEffect(() => {
    committingRef.current = committing;
  });

  // Saving asks first when the connection's safe mode says so (ANG-25). A refused Touch ID
  // (not a cancelled one) is shown like a failed save, until the next edit.
  const [approval, setApproval] = useState<{ changes: typeof changes; error: unknown } | null>(
    null,
  );
  const approving = useRef(false);
  const catalog = described.data?.columns;
  /** `reviewed`: what is known to be wrong was seen, and it is to be sent all the same. */
  const requestCommit = useCallback(
    async (reviewed: boolean) => {
      const staged = useChangesStore.getState().byTab[tab.id] ?? EMPTY_CHANGES;
      const pendingNow = summarize(staged);
      if (pendingNow.total === 0 || approving.current || committingRef.current) return;
      if (!reviewed && findProblems(staged, catalog ?? []).some((p) => p.sure)) {
        setPreviewOpen(true);
        return;
      }
      approving.current = true;
      setApproval(null);
      try {
        const approved = await approve({
          title: `Save changes to ${connectionName}?`,
          lines: [describePending(pendingNow), `in ${tab.schema}.${tab.name}`],
          confirm: `Save to ${connectionName}`,
          reason: `save changes to ${connectionName}`,
        });
        if (approved) {
          commitNow(undefined, {
            // To the cell it is about, if that is on this page.
            onError: (error) => {
              if (!isAppError(error) || !error.place) return;
              const [first] = refusedCells(staged, error.place, refusalText(error));
              const target = first && targetOf(first);
              if (!target) return;
              setPreviewOpen(false);
              setGoTo({ target, column: first.column });
            },
          });
        }
      } catch (error) {
        setApproval({ changes: staged, error });
      } finally {
        approving.current = false;
      }
    },
    [approve, catalog, commitNow, connectionName, tab.id, tab.schema, tab.name, targetOf],
  );

  useEffect(() => {
    // Not while writing: the write itself drops the staged edits when it is done.
    if (!committingRef.current) resetCommit();
  }, [changes, resetCommit]);

  // Save writes, the preview shows the SQL, discard throws the edits away (keys: `commands.ts`).
  const staged = () => summarize(useChangesStore.getState().byTab[tab.id] ?? EMPTY_CHANGES).total;
  useShortcut("table.save", () => {
    // An open cell editor holds an edit that isn't staged yet: closing it stages it.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-cell-editor]")) active.blur();
    // With the review open, what is wrong has been seen.
    if (staged() > 0 && !committing) void requestCommit(previewOpen);
  });
  useShortcut("table.preview", () => {
    if (staged() > 0) setPreviewOpen(true);
  });
  useShortcut("table.discard", (e) => {
    const typing =
      e?.target instanceof HTMLElement &&
      (e.target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.target.tagName));
    if (typing) return false;
    useChangesStore.getState().discard(tab.id);
    setPreviewOpen(false);
  });

  // Add a row at the top.
  const addRow = editing?.onAddRow;
  useShortcut("table.addRow", () => addRow?.(), { enabled: Boolean(addRow) });

  const whole = useWholeTable(loader, held, total, rows.isPlaceholderData, (row) =>
    setGoTo({ target: { kind: "page", row }, column: null }),
  );
  useShortcut("table.goToRow", () => whole.setGoing(true), {
    enabled: !paged && held !== undefined,
  });

  // The columns come from the catalog, so the bar works even when the rows failed to load.
  const filterColumns = (described.data?.columns ?? page?.columns ?? []).map((c) => ({
    name: c.name,
    typeName: c.typeName,
    typeOid: c.typeOid,
  }));
  const filteredColumns = useMemo(
    () => new Set(filter.applied.filters.map((f) => f.column)),
    [filter.applied.filters],
  );
  const filterColumn = (column: string) => {
    update({ filter: { ...filter, open: true } });
    setAdding({ column });
  };

  const openFilter = useCallback(() => {
    update({ filter: { ...filter, open: true } });
    setAdding({ column: null });
  }, [update, filter]);
  const closeFilter = () => {
    setAdding(null);
    update({ filter: { ...filter, open: false } });
  };
  const applyFilter = (next: FilterState) => update({ filter: next, page: 0 });

  // Opens the bar. The sidebar's own search has the same keys when the focus is there.
  useShortcut("table.filter", () => openFilter());
  useShortcut("table.export", () => setExporting(true));
  useShortcut("table.detail", () => toggleDetail());

  // Why the last save failed (the server's answer, or the approval that was refused).
  const failure = commit.error ?? (approval?.changes === changes ? approval.error : null);

  let body;
  if (rows.isPending) {
    body = (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <LoadingBar />
        <TableSkeleton columns={(described.data?.columns ?? []).map((c) => c.name)} />
      </div>
    );
  } else if (!page || blockingError(rows) !== null) {
    body = (
      <div role="alert" className="flex flex-col items-center gap-2 p-6 text-center text-sm">
        <p className="font-medium text-destructive">{errorMessage(rows.error)}</p>
        {errorDetails(rows.error).map((line) => (
          <p key={line} className="text-xs text-muted-foreground">
            {line}
          </p>
        ))}
        <div className="mt-1 flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void rows.refetch()}>
            Try again
          </Button>
          {filterCount > 0 && (
            <>
              {!filter.open && (
                <Button variant="outline" size="sm" onClick={openFilter}>
                  Edit filter
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => update({ filter: clearAll(filter), page: 0 })}
              >
                Clear filter
              </Button>
            </>
          )}
        </div>
      </div>
    );
  } else {
    body = (
      <>
        <div className="relative min-h-0 flex-1">
          {rows.isFetching && <LoadingBar />}
          {changed && (
            <p role="status" className="sr-only">
              {changed.cells.size === 1 ? "1 cell changed" : `${changed.cells.size} cells changed`}
            </p>
          )}
          {/* The old rows stay until the new ones are here, dimmed if that takes a moment. */}
          <div
            className={cn(
              "h-full",
              rows.isFetching && "opacity-60 transition-opacity delay-150 duration-150",
            )}
          >
            <FindableGrid
              onSearchEverywhere={(text) => findEverywhere(tab.schema, text, "contains")}
              columns={page.columns}
              rows={page.rows}
              {...(held && {
                rowCount: rowsToShow(held, total),
                firstLoaded: held.start,
                onNeedRows: whole.needRows,
              })}
              firstRowNumber={offset + 1}
              layout={layout}
              onLayoutChange={onLayoutChange}
              sort={view.sort}
              onSortChange={(sort) => update({ sort, page: 0 })}
              onFilterBy={(column, op, values) =>
                applyFilter(withCondition(filter, column, op, values))
              }
              onFindEverywhere={(value) => findEverywhere(tab.schema, value)}
              {...(editing ? { editing } : {})}
              {...(readOnly
                ? {
                    onRefuse: () =>
                      notify("This connection is read-only", {
                        id: "read-only",
                        failed: true,
                        description: readOnly.reason,
                        action: { label: readOnly.wayOut.label, onClick: leaveReadOnly },
                      }),
                  }
                : {})}
              onActiveRowChange={setActiveRow}
              // Not while the previous filter's rows are still on screen.
              focusFirstRow={focusRequested && !rows.isPlaceholderData}
              focusColumn={focusColumn}
              onFocused={clearRowFocus}
              goTo={goTo}
              changed={changed}
              {...(foreignKeys ? { foreignKeys } : {})}
              {...(described.data ? { columnInfo: described.data.columns } : {})}
              filteredColumns={filteredColumns}
              onFilterColumn={filterColumn}
              summaryOf={(column, close) => (
                <ColumnSummaryPanel
                  connectionId={connectionId}
                  schema={tab.schema}
                  table={tab.name}
                  column={column.name}
                  typeName={column.typeName}
                  applied={filter.applied}
                  onFilter={(value) => {
                    close();
                    applyFilter(withCondition(filter, column.name, "eq", [value]));
                  }}
                />
              )}
              memory={{
                key: placeKey,
                ready: !rows.isPlaceholderData,
                fromTop: !paged,
              }}
              copyTarget={{
                schema: tab.schema,
                table: tab.name,
                keyColumns:
                  page.identity.kind === "primaryKey" || page.identity.kind === "uniqueIndex"
                    ? page.identity.columns
                    : null,
              }}
            />
          </div>
          {page.rows.length === 0 &&
            (filterCount > 0 && pageNumber === 0 && !rows.isPlaceholderData ? (
              <NoMatches
                connectionId={connectionId}
                schema={tab.schema}
                table={tab.name}
                filter={filter}
                kindOf={(name) => {
                  const found = filterColumns.find((c) => c.name === name);
                  return typeKind(found?.typeName ?? "", found?.typeOid);
                }}
                queryMs={queryMs}
                onChange={applyFilter}
              />
            ) : (
              <p className="pointer-events-none absolute inset-x-0 top-24 text-center text-sm text-muted-foreground">
                {filterCount > 0 ? "No rows match the filter." : "This table has no rows."}
              </p>
            ))}
        </div>
        <GridFooter
          {...(held && {
            position: (
              <RowPosition
                onScreen={whole.onScreen}
                total={total}
                open={whole.going}
                onOpenChange={whole.setGoing}
                onGoTo={whole.goToRow}
                onEnd={() => void whole.goToEnd()}
              />
            ),
          })}
          page={view.page}
          pageSize={view.pageSize}
          rowCount={page.rows.length}
          hasMore={page.hasMore}
          total={total}
          queryMs={queryMs}
          {...(pending > 0
            ? {
                pending: (
                  <PendingChip
                    previewLabel="Review"
                    text={`${describePending(summary)} not saved`}
                    wrong={problems.filter((p) => p.sure).length}
                    keys={{
                      preview: "table.preview",
                      discard: "table.discard",
                      save: "table.save",
                    }}
                    committing={committing}
                    onPreview={() => setPreviewOpen(true)}
                    onCommit={() => void requestCommit(false)}
                    onDiscard={() => {
                      useChangesStore.getState().discard(tab.id);
                      setPreviewOpen(false);
                    }}
                  />
                ),
              }
            : {})}
          columns={page.columns}
          layout={layout}
          onPage={(next) => update({ page: next })}
          onPageSize={(pageSize) => update({ pageSize, page: 0 })}
          onLayoutChange={onLayoutChange}
          onCountExactly={() => setExactFor(appliedKey)}
          onExport={() => setExporting(true)}
          {...(safeMode !== "read-only" &&
          (tab.objectKind === "table" || tab.objectKind === "partitionedTable")
            ? {
                onImport: () =>
                  useImportDialog.getState().open({ schema: tab.schema, table: tab.name }),
                onGenerate: () =>
                  useGenerateDialog.getState().open({ schema: tab.schema, table: tab.name }),
              }
            : {})}
        />
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {exporting && (
        <Suspense fallback={null}>
          <ExportDialog
            connectionId={connectionId}
            seed={{
              kind: "table",
              schema: tab.schema,
              table: tab.name,
              filters: filter.applied.filters,
              rawWhere: filter.applied.rawWhere,
              sort: view.sort,
            }}
            onClose={() => setExporting(false)}
          />
        </Suspense>
      )}
      {filter.open && (
        <FilterBar
          connectionId={connectionId}
          columns={filterColumns}
          state={filter}
          onApply={applyFilter}
          onClose={closeFilter}
          adding={adding}
          onAdding={setAdding}
        />
      )}
      <BookmarkNotice connectionId={connectionId} tab={tab} />
      {readOnly && page && <ReadOnlyBanner why={readOnly} onWayOut={leaveReadOnly} />}
      {pending > 0 && failure !== null && failure !== undefined && (
        <CommitError
          error={failure}
          onShow={
            refused.some((p) => targetOf(p) !== null) ? () => showProblem(refused[0]) : undefined
          }
        />
      )}
      {/* Said once the rows are there, and again only when their number is another. */}
      <p role="status" className="sr-only">
        {rows.isPending || rows.isPlaceholderData || !page
          ? ""
          : total
            ? spokenRows(total.count, total.exact)
            : `${page.hasMore ? "First " : ""}${spokenRows(page.rows.length, true)}`}
      </p>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">{body}</div>
        {detailOpen && page && described.data && (
          <RowDetailPanel
            rowKey={detail.key}
            connectionId={connectionId}
            columns={described.data.columns}
            row={detail.row}
            editable={editing !== undefined}
            onEdit={(column, value) =>
              detail.target && editing?.onEdit(detail.target, column, value)
            }
            onRevert={(column) => detail.target && editing?.onRevert(detail.target, column)}
            onClose={toggleDetail}
            schema={tab.schema}
            table={tab.name}
            onFilterWhere={(where) => applyFilter(withAlsoWhere(filter, where))}
            foreignKeys={fkGroups}
            incoming={incoming.data ?? []}
            onOpenTab={(stop) =>
              void openTableWhere(connectionId, stop.schema, stop.table, stop.conditions).catch(
                () => undefined,
              )
            }
          />
        )}
      </div>
      <ReviewDialog
        open={previewOpen && pending > 0}
        onOpenChange={setPreviewOpen}
        connectionId={connectionId}
        schema={tab.schema}
        table={tab.name}
        changes={changes}
        onChange={(update) => {
          useChangesStore.getState().change(tab.id, update);
          // With the last one taken back it closes, and must not open by itself at the next edit.
          if (summarize(useChangesStore.getState().byTab[tab.id] ?? EMPTY_CHANGES).total === 0) {
            setPreviewOpen(false);
          }
        }}
        problems={problems}
        onGoTo={(problem) => {
          setPreviewOpen(false);
          showProblem(problem);
        }}
        committing={committing}
        onCommit={() => void requestCommit(true)}
      />
    </div>
  );
}
