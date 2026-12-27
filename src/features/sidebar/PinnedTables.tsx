import { XIcon } from "lucide-react";
import { useRef, type PointerEvent } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useRecents } from "@/features/palette/recents";
import { useSchemaObjects } from "@/features/palette/useAllObjects";
import { SideSection } from "@/features/explorer/SideSection";
import { rowClass } from "@/features/explorer/rowStyle";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import {
  clashingNames,
  movePin,
  recentNotPinned,
  sameTable,
  togglePin,
  type PinnedTable,
} from "@/features/sidebar/pinList";
import { usePins } from "@/features/sidebar/pins";
import { cn } from "@/lib/utils";
import { tableTabId, useTabsStore } from "@/stores/tabs";

const NO_RECENTS: never[] = [];
/** Pointer travel before a press on a pin turns into a drag. */
const DRAG_THRESHOLD = 5;

/** Pinned and recently used tables, at the foot of the explorer (ANG-149). */
export function PinnedTables({ connectionId }: { connectionId: string }) {
  const { pins, setPins } = usePins(connectionId);
  const recents = useRecents((s) => s.byConnection[connectionId]) ?? NO_RECENTS;
  // Only the schemas these tables are in: a database can have hundreds.
  const wanted = new Set([...pins, ...recents].map((table) => table.schema));
  const { objects, pending } = useSchemaObjects(connectionId, wanted);
  const activeId = useTabsStore((s) => s.activeId);
  const openTable = useTabsStore((s) => s.openTable);
  const drag = useRef<{ from: number; startY: number } | null>(null);
  const dragged = useRef(false);

  const exists = (table: PinnedTable) => objects.some((o) => sameTable(o, table));
  // A recent table that is gone (or belongs to another database) is simply not listed.
  const recent = recentNotPinned(recents.filter(exists), pins);
  if (pins.length === 0 && recent.length === 0) return null;
  const clashes = clashingNames([...pins, ...recent]);

  const onPointerDown = (e: PointerEvent, index: number) => {
    if (e.button !== 0) return;
    drag.current = { from: index, startY: e.clientY };
    dragged.current = false;
    // The release can be anywhere; without this a later drag over the pins would move them.
    window.addEventListener("pointerup", () => (drag.current = null), { once: true });
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || (e.buttons & 1) === 0) return;
    if (!dragged.current && Math.abs(e.clientY - d.startY) < DRAG_THRESHOLD) return;
    dragged.current = true;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-pin-index]");
    const to = Number(over?.getAttribute("data-pin-index") ?? d.from);
    if (to === d.from) return;
    setPins(movePin(pins, d.from, to));
    d.from = to;
  };

  const row = (table: PinnedTable, index: number | null) => {
    const Icon = OBJECT_ICONS[table.kind];
    const missing = !pending && !exists(table);
    const open = (keep: boolean) => {
      if (!missing) openTable(table, keep);
    };
    return (
      <ContextMenu key={`${index === null ? "recent" : "pin"}:${table.schema}.${table.name}`}>
        <ContextMenuTrigger asChild>
          <div
            data-pin-index={index ?? undefined}
            className="group flex h-7 items-center px-1.5 py-px"
            {...(index === null
              ? {}
              : {
                  onPointerDown: (e: PointerEvent) => onPointerDown(e, index),
                  onPointerMove,
                })}
          >
            <button
              type="button"
              onClick={() => {
                // The click that ends a drag is not a request to open.
                if (dragged.current) dragged.current = false;
                else open(false);
              }}
              onDoubleClick={() => open(true)}
              title={missing ? `${table.schema}.${table.name} is not there any more` : undefined}
              className={rowClass({
                front: activeId === tableTabId(table.schema, table.name),
                className: cn("min-w-0 flex-1 pl-4 text-left", missing && "text-muted-foreground"),
              })}
            >
              <Icon className={cn("size-3.5 shrink-0", OBJECT_COLORS[table.kind])} />
              <span className="min-w-0 truncate">
                {clashes.has(table.name) && (
                  <span className="text-muted-foreground">{table.schema}.</span>
                )}
                {table.name}
              </span>
              {missing && <span className="ml-auto text-[11px]">missing</span>}
            </button>
            {missing && index !== null && (
              <button
                type="button"
                aria-label={`Unpin ${table.name}`}
                onClick={() => setPins(togglePin(pins, table))}
                className="rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent"
              >
                <XIcon className="size-3" />
              </button>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={() => setPins(togglePin(pins, table))}>
            {index === null ? "Pin to sidebar" : "Unpin from sidebar"}
          </ContextMenuItem>
          {index !== null && (
            <>
              <ContextMenuItem
                disabled={index === 0}
                onSelect={() => setPins(movePin(pins, index, index - 1))}
              >
                Move up
              </ContextMenuItem>
              <ContextMenuItem
                disabled={index === pins.length - 1}
                onSelect={() => setPins(movePin(pins, index, index + 1))}
              >
                Move down
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  return (
    <>
      {pins.length > 0 && (
        <SideSection id="pinned" title="Pinned" count={pins.length}>
          {pins.map((table, i) => row(table, i))}
        </SideSection>
      )}
      {recent.length > 0 && (
        <SideSection id="recent" title="Recent" count={recent.length}>
          {recent.map((table) => row(table, null))}
        </SideSection>
      )}
    </>
  );
}
