import type { DataEditorRef } from "@glideapps/glide-data-grid";
import { useLayoutEffect, useMemo, useState, type ReactNode, type RefObject } from "react";

import type { CellValue } from "@/features/grid/editing/changes";
import { JsonTree } from "@/features/grid/detail/JsonTree";
import { relativeTime } from "@/features/grid/pretty";
import {
  byteCount,
  hexPiece,
  lookKind,
  pieces,
  placeBeside,
  textPiece,
  type Piece,
  type Place,
} from "@/features/grid/quick/place";
import { temporalKind } from "@/features/grid/temporal";
import { formatBytes } from "@/lib/format";
import { tryParseJson } from "@/lib/json";
import { cn } from "@/lib/utils";

/** Lines of a JSON tree that are opened at first. */
const ROOM = 14;

/** The grid scrolls to a newly selected cell by itself: where that ended up is known after this. */
const SETTLED_MS = 120;

/**
 * The whole value of the selected cell, beside it (ANG-176): Space shows it, the arrows go to
 * another cell while it stays. It comes from the keyboard, so nothing about it moves.
 */
export function QuickLook({
  grid,
  area,
  cell: [col, row],
  moved,
  name,
  typeName,
  value,
  onClose,
}: {
  grid: RefObject<DataEditorRef | null>;
  /** What the grid fills: the panel stays inside. */
  area: RefObject<HTMLElement | null>;
  cell: readonly [number, number];
  /** Another number each time the cells were scrolled. */
  moved: number;
  name: string;
  typeName: string;
  value: CellValue;
  onClose: () => void;
}) {
  const [place, setPlace] = useState<Place | null>(null);
  useLayoutEffect(() => {
    const box = area.current;
    if (!box) return;
    const measure = () => {
      const bounds = grid.current?.getBounds(col, row);
      const { left, top, width, height } = box.getBoundingClientRect();
      setPlace(
        bounds
          ? placeBeside({ ...bounds, x: bounds.x - left, y: bounds.y - top }, { width, height })
          : null,
      );
    };
    measure();
    const frame = requestAnimationFrame(measure);
    const settled = setTimeout(measure, SETTLED_MS);
    const resized = new ResizeObserver(measure);
    resized.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      resized.disconnect();
    };
  }, [grid, area, col, row, moved]);

  if (!place) return null;
  const text = value.kind === "value" ? value.text : null;
  return (
    <div
      role="group"
      aria-label={`Quick look at ${name}`}
      // A click in it, to select text, takes the keys along: they go on working.
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape" && !(e.key === " " && e.target === e.currentTarget)) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      // The menu of the grid is about cells. Here it is the one of macOS, with Copy.
      onContextMenu={(e) => e.stopPropagation()}
      style={place}
      className="absolute z-10 flex flex-col overflow-hidden rounded-lg bg-popover text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
    >
      <div className="flex shrink-0 items-baseline gap-2 border-b px-2.5 py-1.5">
        <span className="truncate font-medium">{name}</span>
        <span className="shrink-0 text-muted-foreground">{typeName}</span>
        <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
          {text !== null && sizeOf(typeName, text)}
        </span>
      </div>
      <Body key={`${row}:${col}`} name={name} typeName={typeName} value={value} />
    </div>
  );
}

function sizeOf(typeName: string, text: string): string | null {
  if (typeName === "bytea" && text.startsWith("\\x")) return formatBytes(byteCount(text));
  if (temporalKind(typeName) !== null) return relativeTime(text, Date.now());
  return `${text.length.toLocaleString("en-US")} ${text.length === 1 ? "character" : "characters"}`;
}

function Body({ name, typeName, value }: { name: string; typeName: string; value: CellValue }) {
  const kind = lookKind(typeName, value);
  const text = value.kind === "value" ? value.text : "";
  const parsed = useMemo(() => (kind === "json" ? tryParseJson(text) : null), [kind, text]);
  if (kind === "null" || kind === "default" || kind === "empty") {
    return (
      <Scrolling>
        <p className="text-muted-foreground italic">
          {kind === "null" ? "NULL" : kind === "default" ? "DEFAULT" : "Empty text"}
        </p>
      </Scrolling>
    );
  }
  if (parsed?.ok) {
    return (
      <Scrolling>
        <JsonTree
          node={parsed.node}
          onChange={() => undefined}
          readOnly
          column={name}
          memory={`quick.${name}`}
          room={ROOM}
          query=""
          matches={[]}
          current={0}
        />
      </Scrolling>
    );
  }
  return <Long text={text} bytes={kind === "bytes"} />;
}

function Scrolling({ children, onEnd }: { children: ReactNode; onEnd?: () => void }) {
  return (
    <div
      onScroll={(e) => {
        const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
        if (scrollHeight - scrollTop - clientHeight < 2 * clientHeight) onEnd?.();
      }}
      className="min-h-0 overflow-auto overscroll-contain px-2.5 py-2 select-text"
    >
      {children}
    </div>
  );
}

/** A text of any length: what comes next is added while it is scrolled. */
function Long({ text, bytes }: { text: string; bytes: boolean }) {
  const [count, setCount] = useState(1);
  const { texts, more } = useMemo(() => {
    const read = (from: number): Piece => (bytes ? hexPiece(text, from) : textPiece(text, from));
    return pieces(read, count);
  }, [text, bytes, count]);
  return (
    <Scrolling {...(more ? { onEnd: () => setCount(count + 1) } : {})}>
      {texts.map((piece, i) => (
        <div
          key={i}
          className={cn(
            "font-mono",
            bytes
              ? "whitespace-pre"
              : "wrap-anywhere whitespace-pre-wrap [contain-intrinsic-height:auto_600px] [content-visibility:auto]",
          )}
        >
          {piece}
        </div>
      ))}
    </Scrolling>
  );
}
