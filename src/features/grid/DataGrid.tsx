import {
  CompactSelection,
  DataEditorCore,
  GridCellKind,
  type DataEditorRef,
  type CellClickedEventArgs,
  type DrawCellCallback,
  type GridCell,
  type GridColumn,
  type DrawHeaderCallback,
  type GridMouseEventArgs,
  type GridKeyEventArgs,
  type GridSelection,
  type HeaderClickedEventArgs,
  type Item,
} from "@glideapps/glide-data-grid";
import "@glideapps/glide-data-grid/dist/index.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { ColumnInfo, FilterOp, ResultColumn, SortSpec } from "@/bindings";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  DELETED_ROW_THEME,
  NEW_ROW_THEME,
  cellFor,
  copyText,
  newRowCell,
} from "@/features/grid/cells";
import {
  MIN_WIDTH,
  EMPTY_LAYOUT,
  autoWidth,
  frozenCount,
  moveColumn,
  orderedNames,
  toggleNamed,
  togglePinned,
  visibleColumns,
  type ColumnLayout,
} from "@/features/grid/columns";
import { CellEditor, type Bounds } from "@/features/grid/editing/CellEditor";
import type { CellValue, NewRow } from "@/features/grid/editing/changes";
import { editorKindOf, isEditableColumn } from "@/features/grid/editing/editorKind";
import { nextBoolean } from "@/features/grid/editing/editorRules";
import type { ForeignKeyGroup } from "@/features/grid/foreignKeys";
import { CELL_RENDERERS, IMAGE_LOADER, type SpokenCell } from "@/features/grid/cellRenderers";
import { problemKey } from "@/features/grid/editing/problems";
import { MONO_FONT, useChipColors, useGridTheme, type ChipColors } from "@/features/grid/gridTheme";
import { chipTone, isStatusColumn, type ChipTone } from "@/features/grid/chips";
import {
  drawBoolean,
  drawChanged,
  drawDateTime,
  drawFound,
  drawItems,
  drawProblem,
} from "@/features/grid/cellDraw";
import { CellFilters } from "@/features/grid/CellFilters";
import { columnFacts, typeKind, usesMono } from "@/features/grid/columnHeader";
import { arrayPreview, relativeTime, splitDateTime } from "@/features/grid/pretty";
import { createFader } from "@/features/grid/fader";
import { temporalKind } from "@/features/grid/temporal";
import { CHUNK, MOST_ROWS, type Stretch } from "@/features/grid/rowWindow";
import type { LinkedNames } from "@/features/grid/linked/useLinkedNames";
import { drawColumnHeader } from "@/features/grid/headerDraw";
import { HeaderTooltip } from "@/features/grid/HeaderTooltip";
import { QuickLook } from "@/features/grid/quick/QuickLook";
import { nextSort } from "@/features/grid/sort";
import { positionOf, rememberPosition } from "@/features/navigation/gridPositions";
import {
  COPY_FORMATS,
  formatRows,
  type CopyColumn,
  type CopyFormat,
  type CopyRow,
  type RowKey,
} from "@/features/grid/clipboard/formats";
import {
  mapByPosition,
  planPaste,
  readLines,
  type ParsedField,
  type PasteColumn,
  type PasteMode,
} from "@/features/grid/clipboard/parse";
import { PasteDialog } from "@/features/grid/clipboard/PasteDialog";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { useShortcutGroup } from "@/features/shortcuts/registry";
import { gridMetrics } from "@/features/appearance/prefs";
import { keyText } from "@/features/shortcuts/keys";
import { errorMessage } from "@/lib/errors";
import { spokenCell } from "@/lib/spoken";
import { notify } from "@/lib/notify";
import { useAppearance } from "@/stores/appearance";
import { useGeneral } from "@/stores/general";
import { isRightToLeft } from "@/lib/cutText";
import { withMainKey } from "@/lib/platform";

/** The row-number column is column 0 of the grid's own coordinates; ours start after it. */
const ROW_MARKER_OFFSET = 1;

/** Each array cell is read once, not on every redraw. */
const previews = new WeakMap<GridCell, ReturnType<typeof arrayPreview>>();

/** How many frames to wait for a grid to take a scroll. */
const SCROLL_TRIES = 30;

const NO_LINE = { horizontalBorderColor: "transparent" };

/** What a chip adds to the width of its text: the dot and the padding on both sides. */
const CHIP_EXTRA = 26;
/** Where its text starts: after the dot. */
const CHIP_TEXT = 17;

/** A status as a chip: a rounded outline in the tone of the value, a dot, the value. */
function drawChip(
  ctx: CanvasRenderingContext2D,
  text: string,
  color: ChipColors[ChipTone],
  font: string,
  rect: { x: number; y: number; width: number; height: number },
) {
  ctx.save();
  ctx.font = font;
  const height = Math.min(20, rect.height - 4);
  const width = ctx.measureText(text).width + CHIP_EXTRA;
  const y = rect.y + (rect.height - height) / 2;
  const middle = rect.y + rect.height / 2;
  ctx.beginPath();
  ctx.roundRect(rect.x + 0.5, y + 0.5, width - 1, height - 1, height / 2);
  ctx.fillStyle = color.fill;
  ctx.fill();
  ctx.strokeStyle = color.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = color.text;
  ctx.beginPath();
  ctx.arc(rect.x + 10, middle, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, rect.x + CHIP_TEXT, middle + 0.5);
  ctx.restore();
}

const LOADING_CELL: GridCell = {
  kind: GridCellKind.Text,
  data: "",
  displayData: "",
  allowOverlay: false,
};

/** So many rows can be selected and still all be loaded. */
const MOST_AT_ONCE = MOST_ROWS - 2 * CHUNK;
const number = new Intl.NumberFormat("en-US");

/** A cell of a row that is not loaded yet: a grey bar where the text will be. */
const SCROLLED_AHEAD: GridCell = {
  kind: GridCellKind.Loading,
  allowOverlay: false,
  skeletonWidth: 60,
  skeletonWidthVariability: 40,
};

type MenuTarget =
  { kind: "header"; column: number } | { kind: "cell"; column: number; row: number };

/** A row of the grid: one the server sent (an index into this page) or one that is to be inserted. */
export type RowTarget = { kind: "page"; row: number } | { kind: "new"; id: string };

/** Until the grid has scrolled and been laid out again. */
const SETTLE_MS = 150;

const NO_PROBLEMS: ReadonlyMap<string, string> = new Map();
const NO_SELECTION: GridSelection = {
  columns: CompactSelection.empty(),
  rows: CompactSelection.empty(),
};
const NO_NEW_ROWS: readonly NewRow[] = [];
const NO_DELETED: ReadonlySet<number> = new Set();

/** What makes a grid editable: left out, the grid is read-only. */
export interface GridEditing {
  connectionId: string;
  /** The table's columns from the catalog (types, nullability, generated). */
  columns: ColumnInfo[];
  /** The staged value of each edited cell, as `"row:column"` (indexes into this page). */
  overrides: ReadonlyMap<string, CellValue>;
  /** Rows to be inserted. They are drawn above the page, in this order. */
  newRows: readonly NewRow[];
  /** Rows of this page (indexes) that are marked for deletion. */
  deleted: ReadonlySet<number>;
  /** What is wrong with a staged value, by `problemKey`. */
  problems: ReadonlyMap<string, string>;
  onEdit: (target: RowTarget, column: string, value: CellValue) => void;
  onRevert: (target: RowTarget, column: string) => void;
  onAddRow: () => void;
  /** ⌘D and the menu: a new row for each, with the values of the original. */
  onDuplicate: (targets: RowTarget[]) => void;
  /** Delete / Backspace and the menu: mark page rows (or take the mark off), drop new rows. */
  onDelete: (targets: RowTarget[]) => void;
  /** Pasted rows: each becomes a new row with these values (other columns stay `DEFAULT`). */
  onPasteRows: (rows: Record<string, CellValue>[]) => void;
  /** Pasted rows that take the place of these: only the named columns change. */
  onPasteOver: (rows: { target: RowTarget; values: Record<string, CellValue> }[]) => void;
  /** ⌘Z and ⇧⌘Z: the last thing done to the unsaved edits. */
  onUndo: () => void;
  onRedo: () => void;
}

interface EditorState {
  /** Column and row of the cell, as shown (hidden columns are not counted). */
  col: number;
  row: number;
  typed: string | undefined;
  bounds: Bounds;
}

export interface DataGridProps {
  columns: ResultColumn[];
  /** Every cell as text, `null` for SQL NULL. One entry per column. */
  rows: (string | null)[][];
  /**
   * For a table of which only a part is loaded: how many rows it has, and the number (from 0) of
   * the first one in `rows`. Page rows are then counted from the start of the table.
   */
  rowCount?: number;
  firstLoaded?: number;
  /** Which rows are on screen, and which are selected: those are needed. */
  onNeedRows?: (onScreen: Stretch, selected: Stretch | null) => void;
  /** Number of the first row, for the row numbers: page 2 of 500 starts at 501. */
  firstRowNumber: number;
  layout: ColumnLayout;
  onLayoutChange: (layout: ColumnLayout) => void;
  sort: SortSpec[];
  onSortChange: (sort: SortSpec[]) => void;
  /** "Filter by this value" in the cell menu. `null` means the cell is NULL. Left out: no item. */
  /** Add a condition made from a cell: "is this", "is not this", … */
  onFilterBy?: (column: string, op: FilterOp, values: string[]) => void;
  /** "Find this value everywhere" in the cell menu: search the schema for it. Left out: no item. */
  onFindEverywhere?: (value: string) => void;
  editing?: GridEditing;
  /** Something was typed in a cell that can't be changed: say why. */
  onRefuse?: () => void;
  /** The row of the selected cell, as a grid row (new rows come first), or `null`. */
  onActiveRowChange?: (row: number | null) => void;
  /** Select the first row once there is one, then say so. */
  focusFirstRow?: boolean;
  /** The column to select in that row, scrolled to; the first one if there is none. */
  focusColumn?: string | null;
  onFocused?: () => void;
  /** A cell to select and scroll to (`column: null`: the one that is selected now); a new object asks again. `keepFocus`: the keys stay where they are. */
  goTo?: { target: RowTarget; column: string | null; keepFocus?: boolean } | null;
  /** Cells of the page that just changed, as `row * columns.length + column`; a new object marks again. */
  changed?: { cells: ReadonlySet<number> } | null;
  /** What Find found: the text in lower case, and its cells as `row * columns.length + column`. */
  marks?: { needle: string; cells: ReadonlySet<number> } | null;
  /** Columns that are (part of) a foreign key get an arrow; following it opens the referenced rows. */
  foreignKeys?: ForeignKeyNavigation;
  /** What the catalog says about the columns, when the rows come from a table. */
  columnInfo?: ColumnInfo[];
  /** Columns the rows are filtered by: a funnel in the header. */
  filteredColumns?: ReadonlySet<string>;
  /** "What is in this column?" in the header menu: a panel under the header. Left out: no item. */
  summaryOf?: (column: ResultColumn, close: () => void) => ReactNode;
  /** "Filter by this column" in the header menu. Left out: no item. */
  onFilterColumn?: (column: string) => void;
  /**
   * Where to come back to: the grid keeps its scroll and selection under `key`, which names the
   * tab and how it is sorted, paged and filtered. `ready`: the rows on screen are that page's.
   */
  memory?: {
    key: string;
    ready: boolean;
    /** With another key and nothing kept, go to the top instead of staying at that height. */
    fromTop?: boolean;
  };
  /** The table the rows come from: lets "Copy as" write `INSERT` and `UPDATE` statements for it. */
  copyTarget?: CopyTarget;
}

export interface CopyTarget {
  schema: string;
  table: string;
  /** The columns that identify a row (primary key or unique index), or `null` without a usable key. */
  keyColumns: string[] | null;
}

/** The rows and columns a copy takes, as grid rows and shown-column indexes. */
interface CopyShape {
  rows: number[];
  columns: number[];
}

export interface ForeignKeyNavigation {
  /** Names of the columns that are part of a foreign key. */
  columns: ReadonlySet<string>;
  /** Open the rows the key of `row` (a grid row) points at. Rejects with a message to show. */
  onFollow: (row: number, column: string) => Promise<void>;
  /** Where the key leads, for the menu: `users`. */
  targetOf: (column: string) => string | undefined;
  /** The whole key a column is part of. */
  groupOf: (column: string) => ForeignKeyGroup | undefined;
  /** Whether the key of `row` has a value (all of them, for a key of several columns). */
  pointsSomewhere: (row: number, column: string) => boolean;
  /** A card with the row that the key of `row` points at. */
  cardFor: (row: number, column: string, byKey: boolean, onOpen: () => void) => ReactNode;
  /** Columns whose keys can have a name beside them. */
  nameable: ReadonlySet<string>;
  /** What the keys are called, by column, for those that show it. */
  names: LinkedNames;
}

/** How long the pointer rests on a key before its card shows, and how long it has to reach it. */
const CARD_REST_MS = 400;
const CARD_LEAVE_MS = 200;
/** A card without this much room under its cell stands above it. */
const CARD_HEIGHT = 220;
const CARD_WIDTH = 288;

interface OpenCard {
  col: number;
  row: number;
  byKey: boolean;
  left: number;
  /** From the top of the grid, or from its bottom when it stands above the cell. */
  top?: number;
  bottom?: number;
}

/** The part of an FK cell that follows the key when clicked, and where the arrow is drawn. */
const ARROW_ZONE = 22;

/** Its own component, so the row is looked up when it is shown and not by the grid. */
function LinkedCard({
  cardFor,
  row,
  column,
  byKey,
  onOpen,
}: {
  cardFor: ForeignKeyNavigation["cardFor"];
  row: number;
  column: string;
  byKey: boolean;
  onOpen: () => void;
}) {
  return cardFor(row, column, byKey, onOpen);
}

/**
 * Canvas grid for rows of text: NULL in grey italics, numbers right-aligned, booleans as
 * checkboxes, long values cut. Headers sort (shift-click adds a column), columns resize, move
 * and hide, and ⌘C copies the selection as tab-separated text. Shared by the table tabs and,
 * later, query results.
 */
export function DataGrid({
  columns,
  rows,
  rowCount = rows.length,
  firstLoaded = 0,
  onNeedRows,
  firstRowNumber,
  layout,
  onLayoutChange,
  sort,
  onSortChange,
  onFilterBy,
  onFindEverywhere,
  editing,
  onRefuse,
  onActiveRowChange,
  focusFirstRow,
  focusColumn,
  onFocused,
  goTo = null,
  marks = null,
  changed = null,
  foreignKeys,
  columnInfo,
  filteredColumns,
  onFilterColumn,
  summaryOf,
  memory,
  copyTarget,
}: DataGridProps) {
  const gridTheme = useGridTheme();
  const chipColors = useChipColors();
  const density = useAppearance((s) => s.density);
  const gridFontSize = useAppearance((s) => s.gridFontSize);
  const byValue = useAppearance((s) => s.gridFont === "auto");
  const { rowHeight, headerHeight } = gridMetrics({ density, gridFontSize });
  const nullDisplay = useGeneral((s) => s.nullDisplay);
  const dateFormat = useGeneral((s) => s.dateFormat);
  const timeZone = useGeneral((s) => s.timeZone);
  const rawValues = useGeneral((s) => s.rawValues);
  const display = useMemo(
    () => ({ nullDisplay, dateFormat, timeZone, rawValues }),
    [nullDisplay, dateFormat, timeZone, rawValues],
  );
  const visible = useMemo(() => visibleColumns(columns, layout), [columns, layout]);
  // What a column looks like is decided by the first rows that are seen of it: it must not change
  // while others are scrolled to.
  const partial = onNeedRows !== undefined;
  const sampleKey = partial ? `${memory?.key}:${memory?.ready}:${rows.length > 0}` : null;
  const [sample, setSample] = useState({ key: sampleKey, rows });
  if (sampleKey !== null && sample.key !== sampleKey) setSample({ key: sampleKey, rows });
  const sampled = sampleKey === null ? rows : sample.rows;
  const chipColumns = useMemo(
    () =>
      new Set(
        rawValues ? [] : columns.filter((c, i) => isStatusColumn(c, i, sampled)).map((c) => c.name),
      ) as ReadonlySet<string>,
    [columns, sampled, rawValues],
  );
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const grid = useRef<DataEditorRef>(null);
  // The column "Filter by this column" was chosen for, until the menu has closed.
  const filtering = useRef<string>(null);

  // Which shown column can be edited, and what the catalog says about it.
  const info = useMemo(
    () => new Map((editing?.columns ?? []).map((c) => [c.name, c])),
    [editing?.columns],
  );
  /** Several lines were pasted and are being looked at. */
  const [pasting, setPasting] = useState<{
    lines: ParsedField[][];
    shown: PasteColumn[];
    at: { column: number; row: number } | null;
  } | null>(null);
  const editableInfo = (col: number) => {
    const column = visible[col]?.column;
    const found = column ? info.get(column.name) : undefined;
    return found && isEditableColumn(found) ? found : undefined;
  };
  const overrides = editing?.overrides;
  const problems = editing?.problems ?? NO_PROBLEMS;
  const newRows = editing?.newRows ?? NO_NEW_ROWS;
  const deleted = editing?.deleted ?? NO_DELETED;
  /** Grid rows above the page: the rows that are to be inserted. */
  const newCount = newRows.length;

  /** The values of a page row, if it is loaded. */
  const rowAt = (row: number) => rows[row - firstLoaded];
  const isLoaded = (g: number) => g >= 0 && (g < newCount || rowAt(g - newCount) !== undefined);
  /** What a grid row is: row `g` counts the new rows first. */
  const targetAt = (g: number): RowTarget | null => {
    const created = newRows[g];
    if (created) return { kind: "new", id: created.id };
    return isLoaded(g) ? { kind: "page", row: g - newCount } : null;
  };
  // The grid only tells us the selection (ours to keep) once it is given one to control.
  const [selection, setSelection] = useState<GridSelection>(NO_SELECTION);
  /** The rows under the selection: whole rows picked by their number, else the rows of the cells. */
  const selectedRows = (): number[] => {
    if (selection.rows.length > 0) return selection.rows.toArray();
    const range = selection.current?.range;
    return range ? Array.from({ length: range.height }, (_, i) => range.y + i) : [];
  };

  /** Something is to be done with rows of which some are not loaded: say so, and do nothing. */
  const refuseUnloaded = (picked: readonly number[]) => {
    if (picked.every(isLoaded)) return false;
    setNotice(
      picked.length > MOST_AT_ONCE
        ? `${number.format(picked.length)} rows are too many at once: copy or change up to ${number.format(MOST_AT_ONCE)}. Export writes all of them to a file.`
        : "These rows are still being read. Try again in a moment.",
    );
    return true;
  };

  // Set while rendering, not in an effect, so the row is selected in the first frame it shows.
  const [focusing, setFocusing] = useState(false);
  const wantsFocus = Boolean(focusFirstRow) && rows.length > 0;
  const focusAt = focusColumn ? visible.findIndex((v) => v.column.name === focusColumn) : 0;
  if (wantsFocus !== focusing) {
    setFocusing(wantsFocus);
    if (wantsFocus) {
      setSelection({
        ...NO_SELECTION,
        current: {
          cell: [Math.max(0, focusAt), newCount],
          range: { x: Math.max(0, focusAt), y: newCount, width: 1, height: 1 },
          rangeStack: [],
        },
      });
    }
  }
  const focusTaken = useRef(false);
  const revealing = useRef(0);
  useEffect(() => {
    if (!focusing) return;
    focusTaken.current = true;
    onActiveRowChange?.(newCount);
    // A grid that has only just appeared ignores a scroll: ask until the scroller moved, once.
    // (Where its cells are lags behind, so asking again after that would scroll too far.) The
    // request ends right away; the scrolling goes on without it.
    const reveal = (tries: number) => {
      const scroller = wrapper.current?.querySelector(".dvn-scroller");
      const before = scroller?.scrollLeft;
      grid.current?.scrollTo(focusAt, newCount);
      if (scroller?.scrollLeft === before && tries < SCROLL_TRIES) {
        revealing.current = requestAnimationFrame(() => reveal(tries + 1));
      }
    };
    cancelAnimationFrame(revealing.current);
    if (focusAt > 0) revealing.current = requestAnimationFrame(() => reveal(0));
    onFocused?.();
  }, [focusing, focusAt, newCount, onActiveRowChange, onFocused]);

  // Going to a cell. The grid scrolls to a newly selected one by itself, and scrolling right after
  // that would come on top of it. Once it is at rest (and the bar with the error is there, which
  // makes it lower) it is asked to have the cell in view, clear of the message at the bottom.
  const [wentTo, setWentTo] = useState<typeof goTo>(null);
  const goCol = !goTo
    ? -1
    : goTo.column === null
      ? (selection.current?.cell[0] ?? 0)
      : visible.findIndex((v) => v.column.name === goTo.column);
  const goTarget = goTo?.target;
  const goRow = !goTarget
    ? -1
    : goTarget.kind === "new"
      ? newRows.findIndex((r) => r.id === goTarget.id)
      : newCount + goTarget.row;
  if (goTo && goTo !== wentTo) {
    setWentTo(goTo);
    if (goRow !== -1) {
      const at = Math.max(0, goCol);
      setSelection({
        ...NO_SELECTION,
        current: {
          cell: [at, goRow],
          range: { x: at, y: goRow, width: 1, height: 1 },
          rangeStack: [],
        },
      });
    }
  }
  useEffect(() => {
    if (!wentTo || goRow === -1) return;
    if (!wentTo.keepFocus) grid.current?.focus();
    onActiveRowChange?.(goRow);
    const timer = setTimeout(
      () => grid.current?.scrollTo(Math.max(0, goCol), goRow, "both", 0, 2 * rowHeight),
      SETTLE_MS,
    );
    return () => clearTimeout(timer);
    // Once for each time it is asked, wherever the cell moves to after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wentTo]);

  // Widths the user hasn't set are worked out once, from the first page, and then kept: pages
  // must not change column widths under the reader.
  const missing = visible.filter((v) => layout.widths[v.column.name] === undefined);
  useEffect(() => {
    if (missing.length === 0 || rows.length === 0) return;
    const widths = { ...layout.widths };
    for (const v of missing) {
      const chip = chipColumns.has(v.column.name) ? CHIP_EXTRA + 12 : 0;
      widths[v.column.name] = autoWidth(v.column, v.index, rows) + chip;
    }
    onLayoutChange({ ...layout, widths });
  }, [missing, rows, layout, onLayoutChange, chipColumns]);

  const gridColumns = useMemo<GridColumn[]>(
    () =>
      visible.map(({ column }) => ({
        id: column.name,
        title: column.name,
        width: layout.widths[column.name] ?? 120,
        // Set per column, so it is merged once and not for every cell.
        ...(byValue && usesMono(typeKind(column.typeName, column.typeOid))
          ? { themeOverride: { fontFamily: MONO_FONT } }
          : {}),
      })),
    [visible, layout.widths, byValue],
  );

  const catalog = useMemo(() => new Map((columnInfo ?? []).map((c) => [c.name, c])), [columnInfo]);
  const drawHeader = useCallback<DrawHeaderCallback>(
    ({ ctx, column, rect, theme }, drawContent) => {
      const at = visible.findIndex((v) => v.column.name === column.id);
      const shown = visible[at]?.column;
      if (!shown) {
        drawContent();
        return;
      }
      const sorted = sort.findIndex((s) => s.column === shown.name);
      const spec = sort[sorted];
      drawColumnHeader(
        ctx,
        rect,
        { ...theme, fontFamily: gridTheme.fontFamily ?? theme.fontFamily },
        shown.name,
        {
          kind: typeKind(shown.typeName, shown.typeOid),
          key: catalog.get(shown.name)?.isPrimaryKey
            ? "primary"
            : foreignKeys?.columns.has(shown.name)
              ? "foreign"
              : null,
          sort: spec ? { dir: spec.dir, order: sort.length > 1 ? sorted + 1 : null } : null,
          filtered: filteredColumns?.has(shown.name) ?? false,
        },
      );
    },
    [visible, sort, catalog, foreignKeys, filteredColumns, gridTheme.fontFamily],
  );

  // The header under the pointer, once it has rested there.
  const [tip, setTip] = useState<{
    name: string;
    facts: string[];
    comment: string | null;
    left: number;
    top: number;
  } | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hideTip = useCallback(() => {
    clearTimeout(tipTimer.current);
    setTip(null);
  }, []);
  useEffect(() => () => clearTimeout(tipTimer.current), []);
  /** What the tooltip says for what is under the pointer, or `null` for nothing. */
  const tipFor = ([col, row]: Item) => {
    const shown = visible[col];
    if (!shown) return null;
    const { name, typeName } = shown.column;
    if (row < 0) {
      const found = catalog.get(name);
      return { name, facts: columnFacts(typeName, found), comment: found?.comment ?? null };
    }
    const value = rowAt(row - newCount)?.[shown.index];
    if (!value || temporalKind(typeName) === null) return null;
    const ago = relativeTime(value, Date.now());
    return ago ? { name: ago, facts: [value], comment: null } : null;
  };

  /** The whole value of the selected cell is shown beside it: Space, until Space or Escape. */
  const [quick, setQuick] = useState(false);
  const [moved, setMoved] = useState(0);
  if (quick && !selection.current) setQuick(false);

  // The card of the row a foreign key points at: after a rest on the cell, or with Space.
  const [card, setCard] = useState<OpenCard | null>(null);
  const cardTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The pointer is in the card, which lies over other cells. */
  const inCard = useRef(false);
  useEffect(() => () => clearTimeout(cardTimer.current), []);
  const closeCard = useCallback(() => {
    clearTimeout(cardTimer.current);
    inCard.current = false;
    setCard(null);
  }, []);
  const linksSomewhere = (col: number, row: number) => {
    const name = visible[col]?.column.name;
    if (!name || !foreignKeys?.columns.has(name) || editor || menu) return false;
    return foreignKeys.pointsSomewhere(row, name);
  };
  const openCard = (col: number, row: number, byKey: boolean) => {
    const bounds = grid.current?.getBounds(col, row);
    const box = wrapper.current?.getBoundingClientRect();
    if (!bounds || !box) return;
    hideTip();
    const under = bounds.y - box.top + bounds.height;
    const above = box.bottom - bounds.y;
    const fits = box.height - under >= CARD_HEIGHT || under - bounds.height < CARD_HEIGHT;
    setCard({
      col,
      row,
      byKey,
      left: Math.max(4, Math.min(bounds.x - box.left, box.width - CARD_WIDTH - 12)),
      ...(fits ? { top: under } : { bottom: above }),
    });
  };
  const hoverCard = (args: GridMouseEventArgs) => {
    clearTimeout(cardTimer.current);
    const [col, row] = args.kind === "cell" ? args.location : [-1, -1];
    if (card && card.col === col && card.row === row) return;
    if (args.kind === "cell" && linksSomewhere(col, row)) {
      cardTimer.current = setTimeout(() => openCard(col, row, false), CARD_REST_MS);
    } else if (card) {
      cardTimer.current = setTimeout(closeCard, CARD_LEAVE_MS);
    }
  };

  const onItemHovered = (args: GridMouseEventArgs) => {
    if (inCard.current) return;
    hoverCard(args);
    hideTip();
    setHovered(args.kind === "cell" ? args.location[1] : null);
    if (args.kind !== "header" && args.kind !== "cell") return;
    const content = tipFor([args.location[0], args.kind === "header" ? -1 : args.location[1]]);
    const box = wrapper.current?.getBoundingClientRect();
    if (!content || !box) return;
    const left = Math.max(4, Math.min(args.bounds.x - box.left, box.width - 296));
    const top = args.bounds.y - box.top + args.bounds.height + 2;
    tipTimer.current = setTimeout(() => setTip({ ...content, left, top }), 600);
  };

  const names = foreignKeys?.names;
  // Cells are built on first draw and reused while the rows, columns and edits stay the same.
  const cellCache = useRef<{
    rows: typeof rows;
    visible: typeof visible;
    overrides: typeof overrides;
    info: typeof info;
    newRows: typeof newRows;
    display: typeof display;
    names: typeof names;
    deleted: typeof deleted;
    problems: typeof problems;
    cells: Map<number, GridCell>;
  } | null>(null);
  const getCellContent = useCallback(
    ([col, row]: Item): GridCell => {
      const v = visible[col];
      if (!v) return LOADING_CELL;
      let cache = cellCache.current;
      if (
        !cache ||
        cache.rows !== rows ||
        cache.visible !== visible ||
        cache.overrides !== overrides ||
        cache.info !== info ||
        cache.newRows !== newRows ||
        cache.display !== display ||
        cache.names !== names ||
        cache.deleted !== deleted ||
        cache.problems !== problems
      ) {
        cache = {
          rows,
          visible,
          overrides,
          info,
          newRows,
          display,
          names,
          deleted,
          problems,
          cells: new Map(),
        };
        cellCache.current = cache;
      }
      const key = row * visible.length + col;
      let cell = cache.cells.get(key);
      if (!cell) {
        const found = info.get(v.column.name);
        const editable = found !== undefined && isEditableColumn(found);
        const created = newRows[row];
        const at = row - newCount;
        let drawn: SpokenCell;
        if (created) {
          drawn = newRowCell(v.column, created.values[v.column.name], editable, display);
        } else {
          const values = rows[at - firstLoaded];
          if (!values && partial) return SCROLLED_AHEAD;
          drawn = cellFor(v.column, values?.[v.index] ?? null, {
            editable,
            edited: overrides?.get(`${at}:${v.index}`),
            display,
          });
        }
        // With names beside them, all the keys stand on the left.
        if (names?.has(v.column.name)) drawn = { ...drawn, contentAlign: "left" };
        const target: RowTarget = created
          ? { kind: "new", id: created.id }
          : { kind: "page", row: at };
        const called =
          drawn.kind === GridCellKind.Text ? names?.get(v.column.name)?.get(drawn.data) : undefined;
        cell = {
          ...drawn,
          spoken: spokenCell(v.column.name, drawn.spoken ?? "", called, {
            created: created !== undefined,
            edited: !created && overrides?.has(`${at}:${v.index}`) === true,
            deleted: !created && deleted.has(at),
            wrong: problems.has(problemKey(target, v.column.name)),
          }),
        } as SpokenCell;
        cache.cells.set(key, cell);
      }
      return cell;
    },
    [
      visible,
      rows,
      firstLoaded,
      partial,
      overrides,
      info,
      newRows,
      newCount,
      display,
      names,
      deleted,
      problems,
    ],
  );

  // New rows are green, rows to delete red with a line through the text.
  const total = rowCount + newCount;
  const [hovered, setHovered] = useState<number | null>(null);
  const hoverFill = gridTheme.bgCellMedium;
  const getRowTheme = useCallback(
    (g: number) => {
      if (g < newCount) return NEW_ROW_THEME;
      if (deleted.has(g - newCount)) return DELETED_ROW_THEME;
      // The grid also draws lines where there are no rows; an empty area should look empty.
      if (g >= total) return NO_LINE;
      return g === hovered && hoverFill ? { bgCell: hoverFill } : undefined;
    },
    [newCount, deleted, total, hovered, hoverFill],
  );
  // The cells that just changed keep a fill for a moment. Only they are drawn again, frame by
  // frame, and scrolling ends it: then the eye is somewhere else.
  const [fader] = useState(createFader);
  const changedAt = useRef<{ cell: [number, number] }[]>([]);
  useEffect(() => {
    changedAt.current = [...(changed?.cells ?? [])].flatMap((at) => {
      const col = visible.findIndex((v) => v.index === at % columns.length);
      return col === -1 ? [] : [{ cell: [col, newCount + Math.floor(at / columns.length)] }];
    });
  }, [changed, visible, columns.length, newCount]);
  useEffect(() => {
    if (!changed) return;
    fader.start(() => grid.current?.updateCells(changedAt.current));
    return fader.stop;
  }, [changed, fader]);
  const fkColumns = foreignKeys?.columns;
  const drawCell = useMemo<DrawCellCallback | undefined>(() => {
    if (
      deleted.size === 0 &&
      !fkColumns?.size &&
      rawValues &&
      problems.size === 0 &&
      !marks &&
      !changed
    )
      return undefined;
    return ({ ctx, cell, theme: cellTheme, rect, row, col }, drawContent) => {
      const column = visible[col]?.column.name;
      const gone = row >= newCount && deleted.has(row - newCount);
      const strength = fader.strength();
      const at = (row - newCount) * columns.length + (visible[col]?.index ?? -1);
      if (strength > 0 && row >= newCount && changed?.cells.has(at)) {
        drawChanged(ctx, rect, chipColors.success.line, strength);
      }
      if (problems.size > 0 && column !== undefined && !gone) {
        const created = newRows[row];
        const target: RowTarget = created
          ? { kind: "new", id: created.id }
          : { kind: "page", row: row - newCount };
        if (problems.has(problemKey(target, column))) drawProblem(ctx, rect, chipColors.danger);
      }
      const isChip =
        cell.kind === GridCellKind.Text &&
        cell.data !== "" &&
        !gone &&
        column !== undefined &&
        chipColumns.has(column);
      const called =
        cell.kind === GridCellKind.Text && column !== undefined && !gone
          ? names?.get(column)?.get(cell.data)
          : undefined;
      if (marks?.cells.has(row * columns.length + (visible[col]?.index ?? -1))) {
        const written = cell.kind === GridCellKind.Text ? cell.displayData : "";
        const text = called === undefined ? written : `${written} ${called}`;
        const right = cell.contentAlign === "right";
        const inset = isChip ? CHIP_TEXT : 0;
        drawFound(ctx, rect, cellTheme, { text, right, inset }, marks.needle, chipColors.warning);
      }
      if (isChip) {
        const font = `${cellTheme.baseFontStyle} ${cellTheme.fontFamily}`;
        const at = { ...rect, x: rect.x + cellTheme.cellHorizontalPadding };
        drawChip(ctx, cell.displayData, chipColors[chipTone(cell.data)], font, at);
        return;
      }
      // Values drawn for reading (never a row about to be deleted: it keeps its strike-through).
      if (!rawValues && !gone) {
        if (cell.kind === GridCellKind.Boolean && typeof cell.data === "boolean") {
          drawBoolean(ctx, rect, cell.data, chipColors.success.text, cellTheme.textMedium);
          return;
        }
        const type = visible[col]?.column.typeName;
        if (cell.kind === GridCellKind.Text && cell.data !== "" && type !== undefined) {
          if (temporalKind(type) !== null) {
            const parts = splitDateTime(cell.displayData);
            if (parts) return drawDateTime(ctx, rect, cellTheme, parts.date, parts.time);
          } else if (type.endsWith("[]")) {
            let preview = previews.get(cell);
            if (preview === undefined) previews.set(cell, (preview = arrayPreview(cell.data)));
            if (preview && preview.total > 0) return drawItems(ctx, rect, cellTheme, preview);
          }
        }
      }

      if (called !== undefined && cell.kind === GridCellKind.Text) {
        // Clear of the arrow.
        const room = { ...rect, width: rect.width - ARROW_ZONE };
        drawDateTime(ctx, room, cellTheme, cell.displayData, called);
      } else drawContent();
      if (cell.kind !== GridCellKind.Text) return;
      const right = cell.contentAlign === "right" || isRightToLeft(cell.displayData);

      // An arrow where the key can be followed: on the side the text is not (numbers sit on the right).
      const name = visible[col]?.column.name;
      if (name && fkColumns?.has(name) && cell.copyData !== "") {
        const x = right ? rect.x + 12 : rect.x + rect.width - 12;
        const y = rect.y + rect.height / 2;
        ctx.save();
        ctx.strokeStyle = "rgba(125, 135, 160, 0.95)";
        ctx.lineWidth = 1.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x - 5, y);
        ctx.lineTo(x + 4, y);
        ctx.moveTo(x + 1, y - 3.5);
        ctx.lineTo(x + 4.5, y);
        ctx.lineTo(x + 1, y + 3.5);
        ctx.stroke();
        ctx.restore();
      }

      // A line through the text of a row that is to be deleted.
      if (row < newCount || !deleted.has(row - newCount)) return;
      const text = cell.displayData ?? cell.data;
      if (text === "") return;
      ctx.save();
      ctx.font = `${cellTheme.baseFontStyle} ${cellTheme.fontFamily}`;
      const width = Math.min(
        ctx.measureText(text).width,
        rect.width - 2 * cellTheme.cellHorizontalPadding,
      );
      const x = right
        ? rect.x + rect.width - cellTheme.cellHorizontalPadding - width
        : rect.x + cellTheme.cellHorizontalPadding;
      ctx.strokeStyle = "rgba(239, 68, 68, 0.9)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, Math.round(rect.y + rect.height / 2) + 0.5);
      ctx.lineTo(x + width, Math.round(rect.y + rect.height / 2) + 0.5);
      ctx.stroke();
      ctx.restore();
    };
  }, [
    deleted,
    newCount,
    newRows,
    problems,
    fkColumns,
    visible,
    chipColumns,
    chipColors,
    rawValues,
    marks,
    changed,
    fader,
    names,
    columns.length,
  ]);

  /** Follow the key of a cell; a refusal ("NULL references nothing") shows as a notice. */
  const follow = (col: number, g: number) => {
    const name = visible[col]?.column.name;
    if (!foreignKeys || !name) return;
    foreignKeys.onFollow(g, name).catch((error: unknown) => setNotice(errorMessage(error)));
  };
  /** ⌥ held at the last press: the grid's own events leave it out. */
  const altDown = useRef(false);
  /** ⌥-clicking filters by the cell. Clicking the arrow of an FK cell with a value, or ⌘-clicking it, follows it. */
  const onCellClicked = ([col, g]: Item, event: CellClickedEventArgs) => {
    const name = visible[col]?.column.name;
    if (altDown.current && onFilterBy && name && g >= newCount) {
      const value = currentValue(g, col);
      if (value.kind === "null") onFilterBy(name, "isNull", []);
      else if (value.kind === "value") onFilterBy(name, "eq", [value.text]);
      return;
    }
    if (!foreignKeys || !name || !foreignKeys.columns.has(name)) return;
    const cell = getCellContent([col, g]);
    if (cell.kind !== GridCellKind.Text || cell.copyData === "") return;
    const right = cell.contentAlign === "right";
    const onArrow = right
      ? event.localEventX <= ARROW_ZONE
      : event.localEventX >= event.bounds.width - ARROW_ZONE;
    if (onArrow || withMainKey(event)) follow(col, g);
  };

  // A new row appears at the top: show it.
  const previousNew = useRef(newCount);
  useEffect(() => {
    if (newCount > previousNew.current) grid.current?.scrollTo(0, 0);
    previousNew.current = newCount;
  }, [newCount]);

  /** The cell as it is now: staged edit if there is one, else what the server sent. */
  const currentValue = (g: number, col: number): CellValue => {
    const v = visible[col];
    if (!v) return { kind: "null" };
    const created = newRows[g];
    if (created) return created.values[v.column.name] ?? { kind: "default" };
    const row = g - newCount;
    const staged = overrides?.get(`${row}:${v.index}`);
    if (staged) return staged;
    const value = rowAt(row)?.[v.index] ?? null;
    return value === null ? { kind: "null" } : { kind: "value", text: value };
  };

  /** What is wrong with the selected cell, if anything. */
  const selectedProblem = (() => {
    const [col, g] = selection.current?.cell ?? [-1, -1];
    const column = visible[col]?.column.name;
    const target = problems.size > 0 && g >= 0 ? targetAt(g) : null;
    const message = target && column ? problems.get(problemKey(target, column)) : undefined;
    return column && message ? { column, message } : null;
  })();

  const isDeletedRow = (g: number) => g >= newCount && deleted.has(g - newCount);
  const refuseDeleted = (g: number) => {
    if (!isDeletedRow(g)) return false;
    setNotice("This row is marked for deletion. Press Delete to bring it back.");
    return true;
  };

  /** The editor covers the window: the grid behind it may scroll or be resized. */
  const editorIsLarge = useRef(false);
  const startEdit = (col: number, g: number, typed?: string) => {
    if (!editing || !editableInfo(col) || refuseUnloaded([g]) || refuseDeleted(g)) return;
    const bounds = grid.current?.getBounds(col, g);
    if (!bounds) return;
    setQuick(false);
    editorIsLarge.current = false;
    setEditor({ col, row: g, typed, bounds });
  };

  const stageValue = (col: number, g: number, value: CellValue) => {
    const column = visible[col]?.column.name;
    const target = targetAt(g);
    if (editing && column && target) editing.onEdit(target, column, value);
  };

  /** The rows a menu or key acts on: the selection if `g` is in it, else just `g`. */
  const targetsFor = (g: number): RowTarget[] => {
    const picked = selectedRows();
    const rowsToUse = picked.includes(g) ? picked : [g];
    if (refuseUnloaded(rowsToUse)) return [];
    return rowsToUse.flatMap((row) => targetAt(row) ?? []);
  };

  const setNullAt = (col: number, row: number) => {
    const found = editableInfo(col);
    if (!found) return;
    if (!found.nullable) {
      setNotice(`${found.name} can't be NULL.`);
      return;
    }
    stageValue(col, row, { kind: "null" });
  };

  // Typing on a selected cell starts editing with that key; ⌘⌫ sets NULL.
  /** The header's menu, from the keyboard: it opens under the header of `col`. */
  const openHeaderMenu = (col: number) => {
    const bounds = grid.current?.getBounds(col, -1);
    if (!bounds) return;
    hideTip();
    wrapper.current?.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: bounds.x + 8,
        clientY: bounds.y + bounds.height,
      }),
    );
    setMenu({ kind: "header", column: col });
  };

  const onKeyDown = (e: GridKeyEventArgs) => {
    if (editor) return;
    const command = e.metaKey || e.ctrlKey;
    // ⌥↓ opens the menu of the column the selected cell is in.
    if (e.key === "ArrowDown" && e.altKey && !command && !e.shiftKey) {
      const col = selection.current?.cell[0];
      if (col === undefined) return;
      e.cancel();
      e.preventDefault();
      openHeaderMenu(col);
      return;
    }
    const plain = !command && !e.altKey && !e.shiftKey;
    if (card && plain && (e.key === "Escape" || e.key === "Enter")) {
      e.cancel();
      e.preventDefault();
      closeCard();
      if (e.key === "Enter") follow(card.col, card.row);
      return;
    }
    // A card that is there because the pointer rests on the key is kept: Space asked for it.
    if ((quick || card?.byKey) && plain && (e.key === " " || e.key === "Escape")) {
      e.cancel();
      e.preventDefault();
      setQuick(false);
      closeCard();
      return;
    }
    // Space on a key shows the row it points at, on anything else the whole value.
    if (e.key === " " && plain) {
      const [col, row] = selection.current?.cell ?? [-1, -1];
      if (linksSomewhere(col, row)) {
        e.cancel();
        e.preventDefault();
        openCard(col, row, true);
        return;
      }
    }
    if (card) closeCard();
    // On a yes / no there is nothing more to look at: Space goes to the next value.
    if (e.key === " " && plain) {
      const [col, row] = selection.current?.cell ?? [-1, -1];
      const info = editing && editableInfo(col);
      if (info && editorKindOf(info) === "bool" && !isDeletedRow(row)) {
        e.cancel();
        e.preventDefault();
        stageValue(col, row, nextBoolean(currentValue(row, col), info.nullable));
        return;
      }
    }
    if (e.key === " " && plain) {
      e.cancel();
      e.preventDefault();
      setQuick(selection.current !== undefined);
      return;
    }
    // The arrows go to another cell while it stays. What changes the cell closes it.
    if (e.key === "Enter" || e.key === "Delete" || e.key === "Backspace") setQuick(false);
    else if (plain && e.key.length === 1) setQuick(false);
    if (!editing) {
      const erase = e.key === "Delete" || e.key === "Backspace";
      if (onRefuse && !command && !e.altKey && (erase || (e.key.length === 1 && e.key !== " "))) {
        e.preventDefault();
        onRefuse();
      }
      return;
    }
    // Delete marks the selected rows for deletion (again: takes the mark off); ⌘D duplicates them.
    if (!command && !e.altKey && !e.shiftKey && (e.key === "Delete" || e.key === "Backspace")) {
      if (refuseUnloaded(selectedRows())) return;
      const targets = selectedRows().flatMap((g) => targetAt(g) ?? []);
      if (targets.length === 0) return;
      e.preventDefault();
      editing.onDelete(targets);
      return;
    }
    if (command && !e.altKey && e.key.toLowerCase() === "z") {
      e.cancel();
      e.preventDefault();
      if (e.shiftKey) editing.onRedo();
      else editing.onUndo();
      return;
    }
    if (command && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "d") {
      if (refuseUnloaded(selectedRows())) return;
      const targets = selectedRows().flatMap((g) => targetAt(g) ?? []);
      if (targets.length === 0) return;
      e.preventDefault();
      editing.onDuplicate(targets);
      return;
    }
    if (!e.location) return;
    const [markedCol, row] = e.location;
    const col = markedCol - ROW_MARKER_OFFSET;
    if (!editableInfo(col)) return;
    // ⇧⌘⌫ is Discard (the table view's); ⌘⌫ alone sets NULL.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === "Backspace") {
      e.preventDefault();
      setNullAt(col, row);
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1 && e.key !== " ") {
      e.preventDefault();
      startEdit(col, row, e.key);
    }
  };

  const closeEditor = () => {
    setEditor(null);
    grid.current?.focus();
  };

  // The message about a refused edit goes away on its own.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  // ---- Copy and paste (ANG-28) ------------------------------------------------------------

  /**
   * What a copy takes. Rows picked by their number: those rows, every shown column. A range of
   * cells: that range. Otherwise, with a cell right-clicked, its row; with a lone selected cell,
   * just that cell.
   */
  const shapeOf = (clicked?: { row: number; col: number }): CopyShape | null => {
    const everyColumn = visible.map((_, i) => i);
    if (selection.rows.length > 0 && (!clicked || selection.rows.hasIndex(clicked.row))) {
      return { rows: selection.rows.toArray(), columns: everyColumn };
    }
    const range = selection.current?.range;
    if (range) {
      const inside =
        clicked &&
        clicked.row >= range.y &&
        clicked.row < range.y + range.height &&
        clicked.col >= range.x &&
        clicked.col < range.x + range.width;
      if (!clicked || inside) {
        return {
          rows: Array.from({ length: range.height }, (_, i) => range.y + i),
          columns: Array.from({ length: range.width }, (_, i) => range.x + i),
        };
      }
    }
    return clicked ? { rows: [clicked.row], columns: everyColumn } : null;
  };

  /** The row's key, from the values the server sent (an edited key still names the old row). */
  const keyOfRow = (g: number): RowKey[] | null => {
    const names = copyTarget?.keyColumns;
    const original = rowAt(g - newCount);
    if (!names || !original) return null;
    const key: RowKey[] = [];
    for (const name of names) {
      const at = columns.findIndex((c) => c.name === name);
      const column = columns[at];
      const value = original[at];
      if (!column || value === null || value === undefined) return null;
      key.push({ column: name, kind: editorKindOf(column), value });
    }
    return key;
  };

  /** The text a copy of `shape` would put on the clipboard, and how many rows it left out. */
  const textFor = (format: CopyFormat, shape: CopyShape) => {
    const shown = shape.columns.flatMap((i) => visible[i] ?? []);
    const copyColumns: CopyColumn[] = shown.map(({ column }) => ({
      name: column.name,
      kind: editorKindOf(column),
    }));
    const copyRows: CopyRow[] = shape.rows.map((g) => ({
      cells: shape.columns.map((i) => currentValue(g, i)),
      key: keyOfRow(g),
    }));
    // One cell is copied as it is, not as a table with one field.
    const only = copyRows.length === 1 && copyColumns.length === 1 ? copyRows[0]?.cells[0] : null;
    if (format === "tsv" && only) {
      return { text: only.kind === "value" ? only.text : "", skipped: 0 };
    }
    return formatRows(format, copyColumns, copyRows, {
      schema: copyTarget?.schema ?? "public",
      name: copyTarget?.table ?? "table",
    });
  };

  /** One copied value needs no message. */
  const copiedNotice = (format: CopyFormat, shape: CopyShape, skipped: number) => {
    const rowCount = shape.rows.length;
    if (rowCount * shape.columns.length <= 1 && format === "tsv") return;
    const label = COPY_FORMATS.find((f) => f.format === format)?.label.split(" (")[0] ?? format;
    notify(`Copied ${rowCount === 1 ? "1 row" : `${rowCount} rows`} as ${label}`, {
      description: skipped > 0 ? `${skipped} without a key left out` : undefined,
      id: "copied",
    });
  };

  const copyShape = (format: CopyFormat, shape: CopyShape) => {
    if (refuseUnloaded(shape.rows)) return;
    const { text, skipped } = textFor(format, shape);
    if (text === "") {
      setNotice(
        format === "update" ? "Nothing to update: these rows have no key." : "Nothing to copy.",
      );
      return;
    }
    void navigator.clipboard.writeText(text).then(
      () => copiedNotice(format, shape, skipped),
      () => setNotice("The clipboard would not accept the copy."),
    );
  };

  const asPasteColumn = (found: ColumnInfo): PasteColumn => ({
    name: found.name,
    kind: editorKindOf(found),
    typeOid: found.typeOid,
    typeName: found.typeName,
    writable: isEditableColumn(found),
    hasDefault: found.defaultValue !== null || found.identity !== null,
    nullable: found.nullable,
  });
  const saveHint = `Save with ${shortcutLabel("table.save")}`;

  /** Stage what was pasted: one step, so one ⌘Z takes all of it back. */
  const stagePaste = (mode: PasteMode, pasted: Record<string, CellValue>[], from: number) => {
    if (!editing) return;
    if (mode === "new") {
      editing.onPasteRows(pasted);
      notify(`Pasted ${pasted.length === 1 ? "1 new row" : `${pasted.length} new rows`}`, {
        description: saveHint,
        id: "pasted",
      });
      return;
    }
    // Rows that are to be deleted keep what they hold.
    const marked = pasted.filter((_, i) => isDeletedRow(from + i)).length;
    editing.onPasteOver(
      pasted.flatMap((values, i) => {
        const target = isDeletedRow(from + i) ? null : targetAt(from + i);
        return target ? [{ target, values }] : [];
      }),
    );
    const done = pasted.length - marked;
    notify(`Pasted over ${done === 1 ? "1 row" : `${done} rows`}`, {
      description: [
        ...(marked > 0 ? [`${marked} marked for deletion left alone`] : []),
        saveHint,
      ].join(". "),
      id: "pasted",
    });
  };

  /**
   * One value goes into the selected cell, one line becomes a new row; more than that is shown
   * first. `asRows`: from the menu, which says "new rows".
   */
  const pasteText = (source: string, asRows = false) => {
    if (!editing) return;
    const lines = readLines(source);
    if (typeof lines === "string") {
      setNotice(lines);
      return;
    }
    const shown = visible.flatMap(({ column }) => {
      const found = info.get(column.name);
      return found ? [asPasteColumn(found)] : [];
    });
    const range = selection.current?.range;
    const at = range ? { column: range.x, row: range.y } : null;
    if (lines.length > 1) {
      setPasting({ lines, shown, at });
      return;
    }
    const [line = []] = lines;
    const column = at && line.length === 1 && !asRows ? visible[at.column]?.column.name : undefined;
    if (at && column !== undefined) {
      if (!editableInfo(at.column)) {
        setNotice(`${column} is made by the database.`);
        return;
      }
      if (refuseDeleted(at.row)) return;
      const { rows: values, problems: wrong } = planPaste(lines, [column], shown, "over");
      const value = values[0]?.[column];
      if (wrong[0]) setNotice(`${column}: ${wrong[0].message}`);
      else if (value) stageValue(at.column, at.row, value);
      return;
    }
    const plan = planPaste(lines, mapByPosition(line.length, shown), shown, "new");
    const [problem] = plan.problems;
    if (problem) setNotice(`${problem.column}: ${problem.message}`);
    else stagePaste("new", plan.rows, 0);
  };

  // "Copy As" of the menu bar copies the selection in the format it names.
  useShortcutGroup(
    COPY_FORMATS.map(({ format }) => `grid.copy.${format}`),
    (id) => {
      const format = id.slice(id.lastIndexOf(".") + 1) as CopyFormat;
      if (format === "insert" || format === "update") {
        if (!copyTarget || (format === "update" && !copyTarget.keyColumns)) return false;
      }
      const shape = shapeOf();
      if (!shape) return false;
      copyShape(format, shape);
    },
  );

  // ⌘C and ⌘V arrive as copy and paste events (the app menu sends them), while the grid has focus.
  // They are caught here, before the grid's own handlers, so what is copied is what is on screen,
  // with edits and new rows, and a pasted table becomes new rows.
  const latest = useRef({
    shapeOf,
    textFor,
    copiedNotice,
    pasteText,
    refuseUnloaded,
    hasEditor: false,
  });
  useEffect(() => {
    latest.current = {
      shapeOf,
      textFor,
      copiedNotice,
      pasteText,
      refuseUnloaded,
      hasEditor: editor !== null,
    };
  });
  useEffect(() => {
    const inGrid = () => wrapper.current?.contains(document.activeElement) === true;
    const onCopy = (e: ClipboardEvent) => {
      if (!inGrid() || latest.current.hasEditor) return;
      const shape = latest.current.shapeOf();
      if (!shape) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (latest.current.refuseUnloaded(shape.rows)) return;
      const { text } = latest.current.textFor("tsv", shape);
      e.clipboardData?.setData("text/plain", text);
      latest.current.copiedNotice("tsv", shape, 0);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!inGrid() || latest.current.hasEditor) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      latest.current.pasteText(e.clipboardData?.getData("text/plain") ?? "");
    };
    window.addEventListener("copy", onCopy, true);
    window.addEventListener("paste", onPaste, true);
    return () => {
      window.removeEventListener("copy", onCopy, true);
      window.removeEventListener("paste", onPaste, true);
    };
  }, []);

  // Back to where these rows were left, once they are here.
  const restored = useRef<string>(null);
  const top = useRef(0);
  const memoryKey = memory?.key;
  const fromTop = memory?.fromTop === true;
  const ready = memory?.ready === true && rows.length > 0;
  useEffect(() => {
    if (!memoryKey || !ready || restored.current === memoryKey) return;
    const kept = positionOf(memoryKey);
    const position = kept ?? (fromTop ? { top: 0, cell: null } : undefined);
    // A grid that has only just appeared ignores a scroll, so ask again until it says it is
    // there. Marked as done only then: until that, what it shows must not replace what was kept.
    let frame = 0;
    const attempt = (tries: number) => {
      if (position && top.current !== position.top && tries < SCROLL_TRIES) {
        grid.current?.scrollTo(0, position.top, "vertical", 0, 0, { vAlign: "start" });
        frame = requestAnimationFrame(() => attempt(tries + 1));
        return;
      }
      restored.current = memoryKey;
      // A cell that was asked for wins over the one that was left.
      if (!position?.cell || focusTaken.current) return;
      const [col, row] = position.cell;
      setSelection({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: position.cell,
          range: { x: col, y: row, width: 1, height: 1 },
          rangeStack: [],
        },
      });
      onActiveRowChange?.(row);
    };
    frame = requestAnimationFrame(() => attempt(0));
    return () => cancelAnimationFrame(frame);
  }, [memoryKey, ready, fromTop, onActiveRowChange]);
  const cell = selection.current?.cell;
  const keep = useCallback(() => {
    // Not while the rows of another page are still on screen.
    if (!memoryKey || restored.current !== memoryKey) return;
    rememberPosition(memoryKey, { top: top.current, cell: cell ? [cell[0], cell[1]] : null });
  }, [memoryKey, cell]);
  useEffect(keep, [keep]);

  // The rows on screen and the selected ones are asked for, as far as the page has them.
  const onScreen = useRef<Stretch>({ from: 0, to: 0 });
  const askForRows = () => {
    if (!onNeedRows) return;
    const pageRows = ({ from, to }: Stretch): Stretch => ({
      from: Math.max(0, Math.min(from - newCount, rowCount)),
      to: Math.max(0, Math.min(to - newCount, rowCount)),
    });
    const range = selection.current?.range;
    const first = selection.rows.first();
    const last = selection.rows.last();
    const selected =
      first !== undefined && last !== undefined
        ? { from: first, to: last + 1 }
        : range
          ? { from: range.y, to: range.y + range.height }
          : null;
    onNeedRows(pageRows(onScreen.current), selected && pageRows(selected));
  };
  useEffect(() => {
    if (onScreen.current.to > 0) askForRows();
    // Scrolling asks by itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  // There were fewer rows than was thought: the selection goes to the last one.
  const selectedRow = selection.current?.cell[1];
  if (partial && selectedRow !== undefined && selectedRow >= total && total > 0) {
    const [col] = selection.current?.cell ?? [0];
    setSelection({
      ...NO_SELECTION,
      current: {
        cell: [col, total - 1],
        range: { x: col, y: total - 1, width: 1, height: 1 },
        rangeStack: [],
      },
    });
  }

  const onHeaderClicked = (col: number, event: HeaderClickedEventArgs) => {
    const name = visible[col]?.column.name;
    if (name) onSortChange(nextSort(sort, name, event.shiftKey));
  };

  const onColumnMoved = (from: number, to: number) => {
    const name = visible[from]?.column.name;
    const target = visible[to]?.column.name;
    if (!name || !target) return;
    onLayoutChange({
      ...layout,
      order: moveColumn(orderedNames(columns, layout), name, target),
    });
  };

  const hide = (name: string) => onLayoutChange({ ...layout, hidden: [...layout.hidden, name] });
  const sortBy = (name: string, dir: "asc" | "desc") =>
    onSortChange([...sort.filter((s) => s.column !== name), { column: name, dir }]);

  const menuColumn = menu ? visible[menu.column] : undefined;
  // The menu's row as text: a page row, or a new row (a value that was set, else empty).
  const menuRow =
    menu?.kind === "cell"
      ? newRows[menu.row]
        ? columns.map((c) => {
            const set = newRows[menu.row]?.values[c.name];
            return set?.kind === "value" ? set.text : null;
          })
        : rowAt(menu.row - newCount)
      : undefined;
  const menuIsNew = menu?.kind === "cell" && menu.row < newCount;
  const menuPageRow = menu?.kind === "cell" ? menu.row - newCount : -1;
  /** The column whose summary is open, and where its header is. */
  const [summary, setSummary] = useState<{ column: string; left: number; width: number } | null>(
    null,
  );
  const summing = useRef<number | null>(null);
  const openSummary = (col: number) => {
    const column = visible[col]?.column.name;
    const box = wrapper.current?.getBoundingClientRect();
    const bounds = grid.current?.getBounds(col, -1);
    if (!column || !box || !bounds) return;
    setSummary({ column, left: Math.max(0, bounds.x - box.left), width: bounds.width });
  };
  const summed = summary && columns.find((c) => c.name === summary.column);
  const quickCell = quick && !editor && !menu ? selection.current?.cell : undefined;
  const quickColumn = quickCell && visible[quickCell[0]]?.column;
  const wrapper = useRef<HTMLDivElement>(null);
  const [gridWidth, setGridWidth] = useState(0);
  useEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setGridWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const frozen = frozenCount(
    visible
      .filter((v) => layout.pinned.includes(v.column.name))
      .map((v) => layout.widths[v.column.name] ?? 120),
    gridWidth,
  );

  return (
    <ContextMenu onOpenChange={(open) => !open && setMenu(null)}>
      <ContextMenuTrigger asChild>
        {/* Clears the target first; the grid's own handlers then set it for what was hit. */}
        <div
          ref={wrapper}
          role="group"
          aria-label={copyTarget ? `Rows of ${copyTarget.table}` : "Result rows"}
          className="relative h-full min-h-0 w-full"
          onContextMenuCapture={() => {
            hideTip();
            closeCard();
            setMenu(null);
          }}
          onPointerDownCapture={(e) => {
            altDown.current = e.altKey;
            hideTip();
            if (!inCard.current) closeCard();
          }}
          onPointerLeave={() => {
            hideTip();
            if (!card?.byKey) closeCard();
            setHovered(null);
          }}
        >
          <DataEditorCore
            renderers={CELL_RENDERERS}
            imageWindowLoader={IMAGE_LOADER}
            ref={grid}
            width="100%"
            height="100%"
            columns={gridColumns}
            freezeColumns={frozen}
            rows={total}
            getCellContent={getCellContent}
            getRowThemeOverride={getRowTheme}
            {...(drawCell ? { drawCell } : {})}
            gridSelection={selection}
            onGridSelectionChange={(picked) => {
              setSelection(picked);
              const row = picked.current?.cell[1] ?? picked.rows.first();
              onActiveRowChange?.(row ?? null);
            }}
            theme={gridTheme}
            drawHeader={drawHeader}
            onItemHovered={onItemHovered}
            verticalBorder={false}
            rowHeight={rowHeight}
            headerHeight={headerHeight}
            rowMarkers={{ kind: "clickable-number", startIndex: firstRowNumber }}
            getCellsForSelection={true}
            onPaste={false}
            columnSelect="none"
            smoothScrollX
            smoothScrollY
            onColumnResize={(column, width) => {
              if (column.id) {
                onLayoutChange({
                  ...layout,
                  widths: { ...layout.widths, [column.id]: Math.max(MIN_WIDTH, Math.round(width)) },
                });
              }
            }}
            onCellActivated={([col, row]) => startEdit(col, row)}
            onCellClicked={onCellClicked}
            onKeyDown={onKeyDown}
            onVisibleRegionChanged={(range) => {
              if (top.current !== range.y) fader.stop();
              top.current = range.y;
              // The grid counts a row or two that are only just out of sight.
              const height = (wrapper.current?.clientHeight ?? 0) - headerHeight;
              const seen = Math.min(range.height, Math.ceil(height / rowHeight));
              onScreen.current = { from: range.y, to: range.y + seen };
              askForRows();
              keep();
              hideTip();
              closeCard();
              if (quick) setMoved((n) => n + 1);
              if (editor && !editorIsLarge.current) setEditor(null);
            }}
            onColumnMoved={onColumnMoved}
            onHeaderClicked={onHeaderClicked}
            onHeaderContextMenu={(column) => {
              setMenu({ kind: "header", column });
            }}
            onCellContextMenu={([column, row]) => {
              setMenu({ kind: "cell", column, row });
            }}
          />
          {editor && editing && editableInfo(editor.col) && (
            <CellEditor
              key={`${editor.row}:${editor.col}`}
              connectionId={editing.connectionId}
              column={editableInfo(editor.col) as ColumnInfo}
              current={currentValue(editor.row, editor.col)}
              typed={editor.typed}
              bounds={editor.bounds}
              group={foreignKeys?.groupOf(visible[editor.col]?.column.name ?? "")}
              onLarge={() => {
                editorIsLarge.current = true;
              }}
              onCommitKey={(values) => {
                const target = targetAt(editor.row);
                // One step, so one ⌘Z takes back every column of the key.
                if (target) editing.onPasteOver([{ target, values }]);
                closeEditor();
              }}
              onCommit={(value) => {
                stageValue(editor.col, editor.row, value);
                closeEditor();
              }}
              onCancel={closeEditor}
            />
          )}
          {pasting && editing && (
            <PasteDialog
              table={copyTarget?.table ?? "this table"}
              lines={pasting.lines}
              shown={pasting.shown}
              columns={[
                ...pasting.shown,
                ...editing.columns
                  .filter((c) => !pasting.shown.some((s) => s.name === c.name))
                  .map(asPasteColumn),
              ]}
              start={
                pasting.at && {
                  column: pasting.at.column,
                  rowName: `${visible[pasting.at.column]?.column.name ?? ""} in ${
                    pasting.at.row < newCount
                      ? `new row ${pasting.at.row + 1}`
                      : `row ${firstRowNumber + pasting.at.row - newCount}`
                  }`,
                  room: newCount + firstLoaded + rows.length - pasting.at.row,
                }
              }
              onPaste={(mode, pasted) => stagePaste(mode, pasted, pasting.at?.row ?? 0)}
              onClose={() => setPasting(null)}
              onClosed={() => grid.current?.focus()}
            />
          )}
          {tip && <HeaderTooltip {...tip} />}
          {summary && summed && summaryOf && (
            <Popover open onOpenChange={(open) => !open && setSummary(null)}>
              <PopoverAnchor asChild>
                <div
                  className="pointer-events-none absolute top-0"
                  style={{ left: summary.left, width: summary.width, height: headerHeight }}
                />
              </PopoverAnchor>
              <PopoverContent
                align="start"
                aria-label={`What is in ${summed.name}`}
                className="max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto p-3"
                // On the panel, not on its first button: Return would filter right away.
                onOpenAutoFocus={(e) => {
                  e.preventDefault();
                  if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
                }}
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  grid.current?.focus();
                }}
              >
                {summaryOf(summed, () => setSummary(null))}
              </PopoverContent>
            </Popover>
          )}
          {quickCell && quickColumn && (
            <QuickLook
              grid={grid}
              area={wrapper}
              cell={quickCell}
              moved={moved}
              name={quickColumn.name}
              typeName={quickColumn.typeName}
              value={currentValue(quickCell[1], quickCell[0])}
              onClose={() => {
                setQuick(false);
                grid.current?.focus();
              }}
            />
          )}
          {card && foreignKeys && (
            <div
              className="absolute z-10"
              style={{ left: card.left, top: card.top, bottom: card.bottom }}
              onPointerEnter={() => {
                inCard.current = true;
                clearTimeout(cardTimer.current);
              }}
              onPointerLeave={closeCard}
            >
              <LinkedCard
                cardFor={foreignKeys.cardFor}
                row={card.row}
                column={visible[card.col]?.column.name ?? ""}
                byKey={card.byKey}
                onOpen={() => {
                  closeCard();
                  follow(card.col, card.row);
                }}
              />
            </div>
          )}
          {!notice && !editor && selectedProblem && (
            <p
              role="status"
              className="pointer-events-none absolute bottom-3 left-3 max-w-[60%] rounded-md border border-danger-solid/40 bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md"
            >
              <span className="font-medium text-danger">{selectedProblem.column}:</span>{" "}
              {selectedProblem.message}
            </p>
          )}
          {notice && (
            <p
              role="status"
              className="pointer-events-none absolute bottom-3 left-3 rounded-md border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md"
            >
              {notice}
            </p>
          )}
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          // So does the summary of a column.
          const about = summing.current;
          if (about !== null) {
            summing.current = null;
            e.preventDefault();
            openSummary(about);
            return;
          }
          // The filter takes the cursor once the menu has let go of it, and keeps it.
          const column = filtering.current;
          if (!column) return;
          filtering.current = null;
          e.preventDefault();
          onFilterColumn?.(column);
        }}
      >
        {menu?.kind === "header" && menuColumn && (
          <>
            {onFilterColumn && (
              <>
                <ContextMenuItem
                  onSelect={() => {
                    filtering.current = menuColumn.column.name;
                  }}
                >
                  Filter by this column
                </ContextMenuItem>
                {summaryOf && (
                  <ContextMenuItem
                    onSelect={() => {
                      summing.current = menu.column;
                    }}
                  >
                    What is in this column?
                  </ContextMenuItem>
                )}
                <ContextMenuSeparator />
              </>
            )}
            <ContextMenuItem onSelect={() => sortBy(menuColumn.column.name, "asc")}>
              Sort ascending
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => sortBy(menuColumn.column.name, "desc")}>
              Sort descending
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!sort.some((s) => s.column === menuColumn.column.name)}
              onSelect={() => onSortChange(sort.filter((s) => s.column !== menuColumn.column.name))}
            >
              Clear sort
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => onLayoutChange(togglePinned(layout, menuColumn.column.name))}
            >
              {layout.pinned.includes(menuColumn.column.name) ? "Unpin column" : "Pin column"}
            </ContextMenuItem>
            {foreignKeys?.nameable.has(menuColumn.column.name) && (
              <ContextMenuItem
                onSelect={() => onLayoutChange(toggleNamed(layout, menuColumn.column.name))}
              >
                {layout.named.includes(menuColumn.column.name) ? "Hide" : "Show"} names from{" "}
                {foreignKeys.targetOf(menuColumn.column.name)}
              </ContextMenuItem>
            )}
            <ContextMenuItem onSelect={() => hide(menuColumn.column.name)}>
              Hide column
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => copyToClipboard(menuColumn.column.name)}>
              Copy column name
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => onLayoutChange(EMPTY_LAYOUT)}>
              Reset columns
            </ContextMenuItem>
          </>
        )}
        {menu?.kind === "cell" && menuColumn && menuRow && (
          <>
            <ContextMenuItem
              onSelect={() => {
                const { column: x, row: y } = menu;
                setSelection({
                  ...NO_SELECTION,
                  current: { cell: [x, y], range: { x, y, width: 1, height: 1 }, rangeStack: [] },
                });
                onActiveRowChange?.(y);
                setQuick(true);
              }}
            >
              Quick look
              <ContextMenuShortcut>Space</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            {editing && editableInfo(menu.column) && (
              <>
                <ContextMenuItem onSelect={() => startEdit(menu.column, menu.row)}>
                  Edit
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => setNullAt(menu.column, menu.row)}>
                  Set NULL
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => stageValue(menu.column, menu.row, { kind: "default" })}
                >
                  Set DEFAULT
                </ContextMenuItem>
                {(menuIsNew
                  ? newRows[menu.row]?.values[menuColumn.column.name] !== undefined
                  : overrides?.has(`${menuPageRow}:${menuColumn.index}`)) && (
                  <ContextMenuItem
                    onSelect={() => {
                      const target = targetAt(menu.row);
                      if (target) editing.onRevert(target, menuColumn.column.name);
                    }}
                  >
                    {menuIsNew ? "Back to DEFAULT" : "Take back change"}
                  </ContextMenuItem>
                )}
                <ContextMenuSeparator />
              </>
            )}
            {foreignKeys?.columns.has(menuColumn.column.name) &&
              menuRow?.[menuColumn.index] != null && (
                <>
                  <ContextMenuItem onSelect={() => follow(menu.column, menu.row)}>
                    Go to {foreignKeys.targetOf(menuColumn.column.name) ?? "referenced row"}
                    <ContextMenuShortcut>{keyText("⌘-click")}</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                </>
              )}
            {editing && (
              <>
                <ContextMenuItem onSelect={() => editing.onDuplicate(targetsFor(menu.row))}>
                  Duplicate row
                  <ContextMenuShortcut>{keyText("⌘D")}</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => editing.onDelete(targetsFor(menu.row))}>
                  {menuIsNew
                    ? "Remove new row"
                    : deleted.has(menuPageRow)
                      ? "Keep row (undo delete)"
                      : "Delete row"}
                  <ContextMenuShortcut>{keyText("⌫")}</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuSeparator />
              </>
            )}
            {onFilterBy && !menuIsNew && (
              <>
                <CellFilters
                  column={menuColumn.column}
                  value={menuRow[menuColumn.index] ?? null}
                  onFilterBy={onFilterBy}
                />
                <ContextMenuSeparator />
              </>
            )}
            {onFindEverywhere && !menuIsNew && (
              <ContextMenuItem
                disabled={(menuRow[menuColumn.index] ?? "").trim() === ""}
                onSelect={() => onFindEverywhere((menuRow[menuColumn.index] ?? "").trim())}
              >
                Find this value everywhere
              </ContextMenuItem>
            )}
            <ContextMenuItem
              onSelect={() => copyToClipboard(copyText(menuRow[menuColumn.index] ?? null))}
            >
              Copy value
            </ContextMenuItem>
            <ContextMenuSub>
              <ContextMenuSubTrigger>Copy as</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {COPY_FORMATS.filter(
                  ({ format }) => copyTarget || (format !== "insert" && format !== "update"),
                ).map(({ format, label }) => (
                  <ContextMenuItem
                    key={format}
                    disabled={format === "update" && !copyTarget?.keyColumns}
                    onSelect={() => {
                      const shape = shapeOf({ row: menu.row, col: menu.column });
                      if (shape) copyShape(format, shape);
                    }}
                  >
                    {label}
                    {format === "tsv" && <ContextMenuShortcut>{keyText("⌘C")}</ContextMenuShortcut>}
                    {format === "update" && !copyTarget?.keyColumns && (
                      <ContextMenuShortcut>needs a key</ContextMenuShortcut>
                    )}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem
              onSelect={() => {
                const shape = shapeOf({ row: menu.row, col: menu.column });
                const names = (shape?.columns ?? [menu.column])
                  .flatMap((i) => visible[i]?.column.name ?? [])
                  .join(", ");
                copyToClipboard(names);
              }}
            >
              Copy column names
            </ContextMenuItem>
            {editing && (
              <ContextMenuItem
                onSelect={() =>
                  void navigator.clipboard.readText().then(
                    (text) => pasteText(text, true),
                    () => setNotice(keyText("Allow pasting, or paste with ⌘V.")),
                  )
                }
              >
                Paste as new rows
              </ContextMenuItem>
            )}
          </>
        )}
        {!menu && <ContextMenuItem disabled>Nothing here</ContextMenuItem>}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function copyToClipboard(text: string) {
  void navigator.clipboard.writeText(text).catch(() => undefined);
}
