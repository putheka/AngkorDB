import { useVirtualizer } from "@tanstack/react-virtual";
import { ExternalLinkIcon, EqualNotIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import type { ColorTag, Difference } from "@/bindings";
import {
  cellText,
  changedCells,
  changeMap,
  columnWidths,
  kindLabel,
  sidesOf,
  type Ends,
} from "@/features/compare/compareModel";
import { SIDE_BODY, SIDE_HEAD } from "@/features/compare/envTint";
import { useShortcut } from "@/features/shortcuts/registry";
import { cn } from "@/lib/utils";

const ROW = 28;
type SideName = "source" | "target";

export interface CompareSide {
  color: ColorTag;
  head: ReactNode;
  /** Why a row can't be opened on this side, or `null`. */
  closed: string | null;
}

/** The key columns of a side: they never take all of it. */
const KEY_PART = "grid max-w-[60%] shrink-0 overflow-hidden border-r border-foreground/10";

/** So that both sides move as one: how far they are scrolled to the right, set on the box. */
const SHIFTED = { transform: "translateX(calc(var(--shift, 0px) * -1))" };

/**
 * The rows that differ, one side next to the other. There is one list with two halves, so a row
 * always stands beside its counterpart, and the strip on the right is the whole list drawn small.
 */
export function CompareSides({
  listed,
  keyColumns,
  columns,
  ends,
  sides,
  middle,
  loading,
  at,
  onAt,
  onOpen,
}: {
  listed: Difference[];
  keyColumns: string[];
  columns: string[];
  ends: Ends;
  sides: Record<SideName, CompareSide>;
  /** Between the two heads. */
  middle: ReactNode;
  /** The values are read once all rows were matched. */
  loading: boolean;
  /** The row that is gone to, as an index into `listed`. */
  at: number;
  onAt: (at: number) => void;
  onOpen: (side: SideName, difference: Difference) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const half = useRef<HTMLDivElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const seen = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(0);
  const [gutter, setGutter] = useState(0);

  // The key stays where it is when the values are scrolled to the right.
  const template = useMemo(() => {
    const tracks = columnWidths(keyColumns, columns, listed).map(
      (width, i) => `calc(${width}ch + ${i === 0 ? 2.5 : 1.25}rem)`,
    );
    return {
      key: tracks.slice(0, keyColumns.length).join(" "),
      values: tracks.slice(keyColumns.length).join(" "),
    };
  }, [keyColumns, columns, listed]);
  const marks = useMemo(() => changeMap(listed.map((d) => d.kind)), [listed]);

  // The compiler can't memoize this hook's functions; it just skips this component.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: listed.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 10,
  });

  /** What of the list is on screen, on the strip. */
  const showSeen = () => {
    const list = scroller.current;
    if (!list || !seen.current) return;
    const all = Math.max(1, list.scrollHeight);
    seen.current.style.top = `${(100 * list.scrollTop) / all}%`;
    seen.current.style.height = `${(100 * list.clientHeight) / all}%`;
  };

  // How much wider the columns are than half the tab, and the room the scrollbar takes.
  useLayoutEffect(() => {
    const measure = () => {
      if (!half.current || !names.current || !scroller.current) return;
      setOver(Math.max(0, names.current.offsetWidth - half.current.clientWidth));
      setGutter(scroller.current.offsetWidth - scroller.current.clientWidth);
      showSeen();
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    if (names.current) observer.observe(names.current);
    return () => observer.disconnect();
  }, [listed.length]);

  // Whoever moves to a row (keys, the buttons above), the list brings it into view.
  useEffect(() => {
    virtualizer.scrollToIndex(at);
  }, [virtualizer, at]);

  const go = (to: number) => onAt(Math.max(0, Math.min(listed.length - 1, to)));
  useShortcut("compare.next", () => go(at + 1), { enabled: listed.length > 0 });
  useShortcut("compare.previous", () => go(at - 1), { enabled: listed.length > 0 });

  const open = (difference: Difference | undefined, side?: SideName) => {
    if (!difference) return;
    const has = sidesOf(difference.kind);
    const wanted = side ?? (has.source ? "source" : "target");
    if (has[wanted] && sides[wanted].closed === null) onOpen(wanted, difference);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / ROW) - 1);
    const to: Record<string, number> = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      PageDown: at + page,
      PageUp: at - page,
      Home: 0,
      End: listed.length - 1,
    };
    const next = to[e.key];
    if (next !== undefined) {
      e.preventDefault();
      go(next);
    } else if (e.key === "Enter" && e.target === e.currentTarget) {
      e.preventDefault();
      open(listed[at]);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && bar.current) {
      e.preventDefault();
      bar.current.scrollLeft += e.key === "ArrowRight" ? 80 : -80;
    }
  };

  /** Press or drag on the strip: that place of the list comes to the middle. */
  const jump = (e: PointerEvent<HTMLDivElement>) => {
    const list = scroller.current;
    if (!list || (e.type === "pointermove" && e.buttons === 0)) return;
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    const strip = e.currentTarget.getBoundingClientRect();
    const part = (e.clientY - strip.top) / strip.height;
    list.scrollTop = part * list.scrollHeight - list.clientHeight / 2;
  };

  const head = (side: SideName) => (
    <div className={cn("min-w-0 flex-1 overflow-hidden", SIDE_HEAD[sides[side].color])}>
      {sides[side].head}
      <div className="flex border-t border-foreground/10 font-mono text-xs">
        <div className={KEY_PART} style={{ gridTemplateColumns: template.key }}>
          {keyColumns.map((name) => (
            <span key={name} title={name} className="truncate px-2.5 py-1 font-medium">
              {name}
            </span>
          ))}
        </div>
        <div ref={side === "source" ? half : undefined} className="min-w-0 flex-1 overflow-hidden">
          <div
            ref={side === "source" ? names : undefined}
            className="grid w-max"
            style={{ gridTemplateColumns: template.values, ...SHIFTED }}
          >
            {columns.map((name) => (
              <span key={name} title={name} className="truncate px-2.5 py-1 text-muted-foreground">
                {name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div ref={box} className="flex min-h-0 flex-1 flex-col">
      <div className="flex border-b" style={{ paddingRight: `calc(${gutter}px + 0.875rem)` }}>
        {head("source")}
        <div className="flex w-10 shrink-0 items-start justify-center pt-2">{middle}</div>
        {head("target")}
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          ref={scroller}
          role="grid"
          tabIndex={0}
          aria-label={`Rows that differ between ${ends.source} and ${ends.target}`}
          aria-rowcount={listed.length}
          aria-activedescendant={listed[at] ? `difference-${at}` : undefined}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto text-xs outline-none focus-visible:-outline-offset-2"
          onScroll={showSeen}
          onKeyDown={onKeyDown}
          onWheel={(e) => {
            if (bar.current && e.deltaX !== 0) bar.current.scrollLeft += e.deltaX;
          }}
        >
          <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const difference = listed[item.index];
              if (!difference) return null;
              return (
                <Row
                  key={item.key}
                  id={`difference-${item.index}`}
                  top={item.start}
                  index={item.index}
                  difference={difference}
                  keyColumns={keyColumns}
                  columns={columns}
                  ends={ends}
                  sides={sides}
                  template={template}
                  loading={loading}
                  selected={item.index === at}
                  onSelect={() => onAt(item.index)}
                  onOpen={(side) => open(difference, side)}
                />
              );
            })}
          </div>
        </div>
        <div
          aria-hidden
          title="All the rows that differ, drawn small"
          className="relative w-3.5 shrink-0 cursor-default touch-none border-l bg-muted/30"
          onPointerDown={jump}
          onPointerMove={jump}
        >
          <div ref={seen} className="absolute inset-x-0 min-h-3 bg-foreground/15" />
          {marks.map((mark) => (
            <div
              key={mark.from}
              className={cn(
                "pointer-events-none absolute min-h-px bg-primary/70",
                mark.source ? "left-0.5" : "left-1/2",
                mark.target ? "right-0.5" : "right-1/2",
              )}
              style={{ top: `${mark.from * 100}%`, height: `${(mark.to - mark.from) * 100}%` }}
            />
          ))}
        </div>
      </div>
      {over > 0 && (
        <div
          ref={bar}
          aria-hidden
          className="shrink-0 overflow-x-auto overflow-y-hidden overscroll-x-contain border-t"
          onScroll={(e) =>
            box.current?.style.setProperty("--shift", `${e.currentTarget.scrollLeft}px`)
          }
        >
          <div className="h-px" style={{ width: `calc(100% + ${over}px)` }} />
        </div>
      )}
    </div>
  );
}

function Row({
  id,
  top,
  index,
  difference,
  keyColumns,
  columns,
  ends,
  sides,
  template,
  loading,
  selected,
  onSelect,
  onOpen,
}: {
  id: string;
  top: number;
  index: number;
  difference: Difference;
  keyColumns: string[];
  columns: string[];
  ends: Ends;
  sides: Record<SideName, CompareSide>;
  template: { key: string; values: string };
  loading: boolean;
  selected: boolean;
  onSelect: () => void;
  onOpen: (side: SideName) => void;
}) {
  const has = sidesOf(difference.kind);
  const marks = changedCells(difference, columns.length);
  const part = (side: SideName) => {
    const name = ends[side];
    if (!has[side]) {
      return (
        <div
          role="gridcell"
          className="flex min-w-0 flex-1 items-center overflow-hidden bg-[repeating-linear-gradient(135deg,transparent_0_5px,var(--border)_5px_6px)]"
        >
          <span className="mx-1 rounded bg-card px-1.5 text-muted-foreground">Not in {name}</span>
        </div>
      );
    }
    const values = difference[side];
    const { closed } = sides[side];
    return (
      <div
        className={cn(
          "flex min-w-0 flex-1 overflow-hidden font-mono",
          SIDE_BODY[sides[side].color],
        )}
      >
        <div className={cn(KEY_PART, "items-center")} style={{ gridTemplateColumns: template.key }}>
          {keyColumns.map((column, i) => (
            <span
              key={column}
              role="gridcell"
              className="flex min-w-0 items-center gap-1 px-2.5 font-medium"
            >
              <span className="truncate" title={difference.key[i]}>
                {difference.key[i]}
              </span>
              {i === 0 && (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Open this row in ${name}`}
                  title={closed ?? `Open this row in ${name}`}
                  disabled={closed !== null}
                  className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 group-hover/row:opacity-100 group-aria-selected/row:opacity-100 hover:text-foreground disabled:opacity-0 group-hover/row:disabled:opacity-40"
                  onClick={() => onOpen(side)}
                >
                  <ExternalLinkIcon className="size-3" />
                </button>
              )}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-hidden">
          <div
            className="grid h-full w-max items-center"
            style={{ gridTemplateColumns: template.values, ...SHIFTED }}
          >
            {columns.map((column, i) => {
              const { text, empty } = cellText(values?.[i]);
              return (
                <span
                  key={column}
                  role="gridcell"
                  title={values ? text : undefined}
                  className={cn(
                    "flex h-full min-w-0 items-center px-2.5",
                    empty && "text-muted-foreground italic",
                    marks[i] && "bg-primary/20 font-medium text-foreground",
                  )}
                >
                  <span className="truncate">{values ? text : loading ? "…" : ""}</span>
                </span>
              );
            })}
          </div>
        </div>
      </div>
    );
  };
  return (
    <div
      id={id}
      role="row"
      aria-rowindex={index + 1}
      aria-selected={selected}
      className="group/row absolute inset-x-0 flex border-b aria-selected:bg-accent"
      style={{ top, height: ROW }}
      onPointerDown={onSelect}
    >
      {part("source")}
      <span
        className="flex w-10 shrink-0 items-center justify-center text-muted-foreground"
        title={kindLabel(difference.kind, ends)}
      >
        {difference.kind === "changed" && <EqualNotIcon aria-hidden className="size-3.5" />}
        <span className="sr-only">{kindLabel(difference.kind, ends)}</span>
      </span>
      {part("target")}
    </div>
  );
}
