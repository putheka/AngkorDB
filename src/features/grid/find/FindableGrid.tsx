import { useEffect, useMemo, useRef, useState } from "react";

import type { CellValue } from "@/bindings";
import { visibleColumns, withHidden } from "@/features/grid/columns";
import { DataGrid, type DataGridProps } from "@/features/grid/DataGrid";
import { FindBar } from "@/features/grid/find/FindBar";
import {
  firstFrom,
  likePattern,
  needleOf,
  search,
  step,
  type FindSource,
  type Found,
  type Place,
} from "@/features/grid/find/search";
import { formatTemporal, temporalKind } from "@/features/grid/temporal";
import { useShortcut } from "@/features/shortcuts/registry";
import { useGeneral } from "@/stores/general";

/** How long the search works before it lets the window breathe, in ms. */
const SLICE = 8;
const NO_OVERRIDES: ReadonlyMap<string, CellValue> = new Map();
const NO_NEW_ROWS: FindSource["newRows"] = [];

/** The grid with Find (⌘F): a bar above it that looks through the rows that are loaded. */
export function FindableGrid({
  onSearchEverywhere,
  ...props
}: DataGridProps & {
  /** Look for a text in the whole schema instead. Left out: not offered. */
  onSearchEverywhere?: (text: string) => void;
}) {
  const {
    columns,
    rows,
    firstLoaded = 0,
    layout,
    editing,
    goTo = null,
    onFilterBy,
    onLayoutChange,
  } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ needle: string; found: Found } | null>(null);
  /** The match that was gone to last. */
  const [place, setPlace] = useState<Place | null>(null);
  const [asked, setAsked] = useState<DataGridProps["goTo"]>(null);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // Whoever asked last decides where the grid goes: the table (to a wrong value) or Find.
  const [seenGoTo, setSeenGoTo] = useState(goTo);
  if (goTo !== seenGoTo) {
    setSeenGoTo(goTo);
    setAsked(null);
  }

  const dateFormat = useGeneral((s) => s.dateFormat);
  const timeZone = useGeneral((s) => s.timeZone);
  const overrides = editing?.overrides ?? NO_OVERRIDES;
  const newRows = editing?.newRows ?? NO_NEW_ROWS;
  const names = props.foreignKeys?.names;
  // As text, so that a column that is only made wider doesn't start the search again.
  const shownKey = visibleColumns(columns, layout)
    .map((v) => v.index)
    .join(",");
  const source = useMemo<FindSource>(
    () => ({
      columns: columns.map(({ name, typeName }) => {
        const called = names?.get(name);
        if (called) return { name, shownAs: (text) => `${text} ${called.get(text) ?? ""}` };
        return temporalKind(typeName) === null
          ? { name }
          : { name, shownAs: (text) => formatTemporal(text, typeName, { dateFormat, timeZone }) };
      }),
      rows,
      start: firstLoaded,
      newRows,
      overrides,
      shown: shownKey === "" ? [] : shownKey.split(",").map(Number),
    }),
    [columns, rows, firstLoaded, newRows, overrides, shownKey, dateFormat, timeZone, names],
  );

  const go = (found: Found, index: number) => {
    const match = found.matches[index];
    const column = match && columns[match.column];
    if (!match || !column) return;
    setPlace({ row: match.row, col: match.col });
    const created = newRows[match.row];
    setAsked({
      target: created
        ? { kind: "new", id: editing?.newRows[match.row]?.id ?? "" }
        : { kind: "page", row: match.row - newRows.length },
      column: column.name,
      keepFocus: true,
    });
  };

  // A new text goes to its first match from where one is; new rows only bring the marks up to date.
  const wentFor = useRef("");
  const arrive = useRef<(needle: string, found: Found) => void>(() => undefined);
  useEffect(() => {
    arrive.current = (needle, found) => {
      setResult({ needle, found });
      if (wentFor.current === needle) return;
      wentFor.current = needle;
      go(found, firstFrom(found.matches, place));
    };
  });
  const needle = needleOf(query);
  useEffect(() => {
    if (!open || needle === "") return;
    const looking = search(source, needle);
    let timer = 0;
    const work = () => {
      const until = performance.now() + SLICE;
      while (performance.now() < until) {
        const { done, value } = looking.next();
        if (done) return arrive.current(needle, value);
      }
      timer = window.setTimeout(work);
    };
    timer = window.setTimeout(work);
    return () => clearTimeout(timer);
  }, [open, needle, source]);

  const current = open && needle !== "" ? result : null;
  const found = current?.found ?? null;
  const at =
    found && place
      ? found.matches.findIndex((m) => m.row === place.row && m.col === place.col)
      : -1;
  const next = (by: 1 | -1) => {
    if (found) go(found, step(found.matches, place, by));
  };

  const marks = useMemo(
    () =>
      current && {
        needle: current.needle,
        cells: new Set(current.found.matches.map((m) => m.row * columns.length + m.column)),
      },
    [current, columns.length],
  );

  const show = () => {
    // Two can stand side by side: the one with the focus looks, else the last one opened.
    const focused = document.activeElement?.closest("[data-findable]");
    if (focused && focused !== box.current) return false;
    setOpen(true);
    input.current?.focus();
    input.current?.select();
  };
  const close = () => {
    setOpen(false);
    box.current
      ?.querySelector<HTMLElement>('canvas[data-testid="data-grid-canvas"]')
      ?.focus({ preventScroll: true });
  };
  useShortcut("grid.find", show);
  useShortcut("grid.findNext", () => next(1), { enabled: open });
  useShortcut("grid.findPrevious", () => next(-1), { enabled: open });

  const matched = found?.matches[Math.max(0, at)];
  const filterName = matched && !matched.written ? columns[matched.column]?.name : undefined;

  return (
    <div ref={box} data-findable className="flex h-full min-h-0 flex-col">
      {open && (
        <FindBar
          input={input}
          query={query}
          onQuery={setQuery}
          loaded={rows.length + newRows.length}
          found={found}
          at={at}
          onStep={next}
          onShowHidden={() =>
            onLayoutChange(
              withHidden(
                layout,
                (found?.hidden ?? []).map((h) => h.column),
                false,
              ),
            )
          }
          filter={
            onFilterBy && filterName !== undefined
              ? {
                  column: filterName,
                  apply: () => onFilterBy(filterName, "iLike", [likePattern(query)]),
                }
              : null
          }
          onSearchEverywhere={
            onSearchEverywhere && found?.matches.length === 0 && query.trim() !== ""
              ? () => onSearchEverywhere(query.trim())
              : null
          }
          onClose={close}
        />
      )}
      <div className="relative min-h-0 flex-1">
        <DataGrid {...props} goTo={asked ?? goTo} marks={marks} />
      </div>
    </div>
  );
}
