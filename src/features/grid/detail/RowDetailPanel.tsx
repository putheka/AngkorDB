import { SearchIcon, XIcon } from "lucide-react";
import { useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

import type { ColumnInfo, IncomingForeignKey } from "@/bindings";
import { Button } from "@/components/ui/button";
import { matchColumns } from "@/features/grid/columns";
import { InspectorFrame } from "@/features/grid/detail/InspectorFrame";
import { DetailField } from "@/features/grid/detail/DetailField";
import { EditorBox } from "@/features/grid/detail/EditorBox";
import { ReadField } from "@/features/grid/detail/ReadField";
import { rowTitle } from "@/features/grid/detail/rowTitle";
import { ReferencedBy } from "@/features/grid/detail/ReferencedBy";
import { groupOf, type ForeignKeyGroup } from "@/features/grid/foreignKeys";
import type { CellValue } from "@/features/grid/editing/changes";
import { editorKindOf, isEditableColumn } from "@/features/grid/editing/editorKind";
import {
  rowBehind,
  rowsPointingHere,
  startWalk,
  stopName,
  walkBack,
  walkOn,
  type Stop,
} from "@/features/grid/walk/walk";
import { WalkLayer } from "@/features/grid/walk/WalkLayer";
import { WalkPath } from "@/features/grid/walk/WalkPath";

/** The row shown in the panel. */
export interface DetailRow {
  /** "Row 12" or "New row". */
  title: string;
  status: "normal" | "new" | "deleted";
  valueOf: (column: string) => CellValue;
  isEdited: (column: string) => boolean;
}

interface RowDetailPanelProps {
  connectionId: string;
  /** Changes with the row: what was being typed belongs to the row it was typed in. */
  rowKey: string;
  columns: ColumnInfo[];
  /** `null` when no row is selected. */
  row: DetailRow | null;
  /** The table can be edited at all (not a view, not read-only). */
  editable: boolean;
  onEdit: (column: string, value: CellValue) => void;
  onRevert: (column: string) => void;
  onClose: () => void;
  /** The table's schema and its foreign keys, in both directions. */
  schema: string;
  foreignKeys: ForeignKeyGroup[];
  incoming: IncomingForeignKey[];
  /** Open the row or the rows that were walked to in a tab of their own. */
  onOpenTab: (stop: Stop) => void;
  table: string;
  /** Show only the rows for which this SQL is true, on top of the filter there is. */
  onFilterWhere: (where: string) => void;
}

/**
 * The selected row as a list of names and values (Space toggles it). A click or Return on a value
 * edits it in place, Tab moves to the next. Edits go into the same staged changes as edits in the
 * grid, so ⌘S saves them together.
 */
export function RowDetailPanel({
  connectionId,
  rowKey,
  columns,
  row,
  editable,
  onEdit,
  onRevert,
  onClose,
  schema,
  foreignKeys,
  incoming,
  onOpenTab,
  table,
  onFilterWhere,
}: RowDetailPanelProps) {
  const writable = editable && row !== null && row.status !== "deleted";
  // Kept while moving between rows, so one column can be watched down the table.
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const shown = useMemo(() => matchColumns(columns, query), [columns, query]);
  const [editing, setEditing] = useState<{ row: string; column: string } | null>(null);
  /** JSON is read as much as it is edited: it stays open while moving through the rows. */
  const staysOpen = (name: string) => {
    const column = columns.find((c) => c.name === name);
    return column !== undefined && editorKindOf(column) === "json";
  };
  const editingColumn =
    editing && (editing.row === rowKey || staysOpen(editing.column)) ? editing.column : null;
  const [showEmpty, setShowEmpty] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const [usedByOpen, setUsedByOpen] = useState(false);

  // Going to linked rows (ANG-208) starts anew with another row of the grid.
  const [walked, setWalked] = useState(() => startWalk(rowKey));
  const walk = walked.from === rowKey ? walked : startWalk(rowKey);
  const walking = walk.depth > 0;
  const stop = walk.steps[walk.depth - 1]?.stop;
  const goTo = (next: Stop | null) => {
    if (next) setWalked(walkOn(walk, next));
  };
  const goBack = (depth: number) => {
    setWalked(walkBack(walk, depth));
    if (depth === 0) {
      requestAnimationFrame(() => list.current?.focus({ preventScroll: true }));
    }
  };
  const textOf = (name: string) => {
    const value = row?.valueOf(name);
    return value?.kind === "value" ? value.text : null;
  };
  const homeKey = columns.filter((c) => c.isPrimaryKey).map((c) => textOf(c.name));
  const homeName =
    homeKey.length > 0 && !homeKey.includes(null)
      ? `${table} ${homeKey.join(", ")}`
      : `${table}, ${row?.title.toLowerCase() ?? ""}`;

  // Columns holding nothing fold into one line, unless someone is looking for them.
  const folded = (name: string) =>
    !showEmpty &&
    !searching &&
    row?.status !== "new" &&
    name !== editingColumn &&
    row?.valueOf(name).kind === "null" &&
    !row.isEdited(name);
  const listed = shown.filter((column) => !folded(column.name));
  const emptyCount = shown.length - listed.length;

  const open = (name: string) => setEditing({ row: rowKey, column: name });
  const close = (name: string) => {
    setEditing(null);
    requestAnimationFrame(() => {
      list.current
        ?.querySelector<HTMLElement>(`[data-field="${CSS.escape(name)}"] [data-value]`)
        ?.focus();
    });
  };

  const onEditorKeyDown = (e: KeyboardEvent<HTMLDivElement>, name: string) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(name);
      return;
    }
    const oneLine = e.target instanceof HTMLInputElement;
    if (e.key !== "Tab" && !(e.key === "Enter" && oneLine)) return;
    e.preventDefault();
    const box = e.currentTarget;
    // Leaving the box is what stages its text; a value that doesn't fit keeps the editor open.
    const typed = document.activeElement;
    if (typed instanceof HTMLElement) typed.blur();
    const step = e.key === "Enter" ? 0 : e.shiftKey ? -1 : 1;
    requestAnimationFrame(() => {
      const wrong = box.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (wrong) return wrong.focus();
      const next = listed[listed.findIndex((c) => c.name === name) + step];
      if (step !== 0 && next) open(next.name);
      else close(name);
    });
  };

  const onEditorBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (editingColumn !== null && staysOpen(editingColumn)) return;
    const box = e.currentTarget;
    const to = e.relatedTarget;
    // Still inside, or in a list the editor opened elsewhere on the page.
    if (to instanceof Node && box.contains(to)) return;
    if (to instanceof Element && to.closest("[data-radix-popper-content-wrapper]")) return;
    requestAnimationFrame(() => {
      if (!box.isConnected || box.contains(document.activeElement)) return;
      if (document.activeElement?.closest("[data-radix-popper-content-wrapper]")) return;
      if (!box.querySelector('[aria-invalid="true"]')) setEditing(null);
    });
  };

  return (
    <InspectorFrame
      label="Row details"
      title={
        row === null
          ? "Details"
          : row.status === "new"
            ? row.title
            : rowTitle(columns, textOf, row.title)
      }
      heading={
        stop && (
          <WalkPath
            names={[
              homeName,
              ...walk.steps.slice(0, walk.depth).map((s) => stopName(s.stop, schema)),
            ]}
            onGo={goBack}
            onOpenTab={() => onOpenTab(stop)}
          />
        )
      }
      onClose={onClose}
      badge={
        !walking && (
          <>
            {row?.status === "new" && (
              <span className="rounded bg-success-solid/20 px-1.5 text-xs text-success">new</span>
            )}
            {row?.status === "deleted" && (
              <span className="rounded bg-danger-solid/20 px-1.5 text-xs text-danger">
                to be deleted
              </span>
            )}
          </>
        )
      }
    >
      {row === null ? (
        <p className="p-4 text-sm text-muted-foreground">Select a row to see all its columns.</p>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-clip">
          <div inert={walking} className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
              <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query !== "") {
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery("");
                  }
                }}
                placeholder="Find a column"
                aria-label="Find a column"
                spellCheck={false}
                autoComplete="off"
                className="h-5 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              />
              {searching && (
                <>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {shown.length} of {columns.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                  >
                    <XIcon />
                  </Button>
                </>
              )}
            </div>
            <div
              ref={list}
              tabIndex={-1}
              className="scroll-edge flex min-h-0 flex-1 flex-col gap-px overflow-y-auto p-2 outline-none"
            >
              {searching && shown.length === 0 && (
                <p className="text-center text-xs text-muted-foreground">
                  No column matches &ldquo;{query.trim()}&rdquo;.
                </p>
              )}
              {listed.map((column) => {
                const group = groupOf(foreignKeys, column.name);
                const filled = group?.pairs.every((p) => row.valueOf(p.column).kind === "value");
                if (column.name !== editingColumn) {
                  return (
                    <ReadField
                      key={column.name}
                      column={column}
                      value={row.valueOf(column.name)}
                      edited={row.isEdited(column.name)}
                      onOpen={() => open(column.name)}
                      follow={
                        group && filled
                          ? { table: group.table, go: () => goTo(rowBehind(group, textOf)) }
                          : undefined
                      }
                    />
                  );
                }
                const field = (
                  <DetailField
                    key={`${rowKey}:${column.name}`}
                    connectionId={connectionId}
                    column={column}
                    value={row.valueOf(column.name)}
                    edited={row.isEdited(column.name)}
                    editable={writable && isEditableColumn(column)}
                    onChange={(value) => onEdit(column.name, value)}
                    onRevert={() => onRevert(column.name)}
                    table={`${connectionId}:${schema}.${table}`}
                    onFilter={onFilterWhere}
                    onDone={staysOpen(column.name) ? () => close(column.name) : undefined}
                    {...(group
                      ? {
                          foreignKey: {
                            group,
                            canFollow: filled === true,
                            onFollow: () => goTo(rowBehind(group, textOf)),
                            onPick: (values: Record<string, string | null>) => {
                              for (const [name, text] of Object.entries(values)) {
                                onEdit(
                                  name,
                                  text === null ? { kind: "null" } : { kind: "value", text },
                                );
                              }
                            },
                          },
                        }
                      : {})}
                  />
                );
                return (
                  <EditorBox
                    key={`${rowKey}:${column.name}`}
                    quiet={editing?.row !== rowKey}
                    onKeyDown={(e) => onEditorKeyDown(e, column.name)}
                    onBlur={onEditorBlur}
                  >
                    {field}
                  </EditorBox>
                );
              })}
              {emptyCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowEmpty(true)}
                  className="shrink-0 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                >
                  {emptyCount === 1 ? "1 empty field" : `${emptyCount} empty fields`}
                </button>
              )}
              {showEmpty && !searching && row.status !== "new" && (
                <button
                  type="button"
                  onClick={() => setShowEmpty(false)}
                  className="shrink-0 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                >
                  Hide empty fields
                </button>
              )}
              {row.status !== "new" && !searching && (
                <ReferencedBy
                  connectionId={connectionId}
                  schema={schema}
                  incoming={incoming}
                  valueOf={textOf}
                  open={usedByOpen}
                  onOpenChange={setUsedByOpen}
                  onOpen={(fk) => goTo(rowsPointingHere(fk, textOf))}
                />
              )}
            </div>
          </div>
          {walk.steps.map((step, i) => (
            <WalkLayer
              key={step.id}
              connectionId={connectionId}
              stop={step.stop}
              home={schema}
              state={i >= walk.depth ? "gone" : i === walk.depth - 1 ? "current" : "behind"}
              usedByOpen={usedByOpen}
              onUsedByOpen={setUsedByOpen}
              onGo={goTo}
              onBack={() => goBack(walk.depth - 1)}
              onOpenTab={() => onOpenTab(step.stop)}
            />
          ))}
        </div>
      )}
    </InspectorFrame>
  );
}
