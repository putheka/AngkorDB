import { XIcon } from "lucide-react";
import { useRef } from "react";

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
import { useSortable } from "@/lib/useSortable";
import { cn } from "@/lib/utils";
import { tableTabId, useTabsStore } from "@/stores/tabs";

const NO_RECENTS: never[] = [];
const pinId = (pin: PinnedTable) => JSON.stringify([pin.schema, pin.name]);

/** Pinned and recently used tables, at the foot of the explorer (ANG-149). */
export function PinnedTables({ connectionId }: { connectionId: string }) {
  const { pins, setPins } = usePins(connectionId);
  const recents = useRecents((s) => s.byConnection[connectionId]) ?? NO_RECENTS;
  // Only the schemas these tables are in: a database can have hundreds.
  const wanted = new Set([...pins, ...recents].map((table) => table.schema));
  const { objects, pending } = useSchemaObjects(connectionId, wanted);
  const activeId = useTabsStore((s) => s.activeId);
  const openTable = useTabsStore((s) => s.openTable);
  const list = useRef<HTMLDivElement>(null);
  const sortable = useSortable(list, {
    axis: "y",
    onMove: (id, to) => {
      const from = pins.findIndex((pin) => pinId(pin) === id);
      if (from !== -1) setPins(movePin(pins, from, to));
    },
  });

  const exists = (table: PinnedTable) => objects.some((o) => sameTable(o, table));
  // A recent table that is gone (or belongs to another database) is simply not listed.
  const recent = recentNotPinned(recents.filter(exists), pins);
  if (pins.length === 0 && recent.length === 0) return null;
  const clashes = clashingNames([...pins, ...recent]);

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
            data-sort={index === null ? undefined : pinId(table)}
            className="group flex h-7 items-center px-1.5 py-px data-lifted:relative data-lifted:z-10 data-lifted:rounded-md data-lifted:bg-sidebar-accent data-lifted:shadow-md"
          >
            <button
              type="button"
              onClick={() => open(false)}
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
            {index === null ? "Pin to the explorer" : "Unpin from the explorer"}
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
        <SideSection id="pinned" title="Pinned" count={pins.length} list={list} {...sortable}>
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
