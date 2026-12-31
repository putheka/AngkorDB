import { BookmarkIcon, ChevronRightIcon, FolderIcon } from "lucide-react";
import {
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import type { SavedQuery } from "@/bindings";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { SideSection } from "@/features/explorer/SideSection";
import { SaveQueryDialog } from "@/features/query/history/SaveQueryDialog";
import { draftFromSaved, type SaveQueryDraft } from "@/features/query/history/saveDraft";
import { openSavedQuery } from "@/features/query/history/openSavedQuery";
import { groupByFolder, oneLine } from "@/features/query/history/historyText";
import { dropPlace, nudge, type Drop } from "@/features/query/history/savedOrigin";
import {
  useDeleteSavedQuery,
  useMoveSavedQuery,
  useSavedQueries,
} from "@/features/query/history/useHistory";
import { cn } from "@/lib/utils";

/** Pointer travel before a press on a query turns into a drag. */
const DRAG_FROM = 4;

/**
 * The saved queries of the open connection, in folders. Drag one to sort, or onto a folder. With
 * none there is no section: the toolbar of a query tab says how to save one.
 */
export function SavedQueries({
  connectionId,
  connectionName,
}: {
  connectionId: string;
  connectionName: string;
}) {
  const saved = useSavedQueries(connectionId);
  const remove = useDeleteSavedQuery();
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<SaveQueryDraft | null>(null);

  const move = useMoveSavedQuery();
  const drag = useRef<{ id: number; startY: number; moving: boolean } | null>(null);
  /** The query that is dragged, and where it would land: `null` where it can't. */
  const [dragged, setDragged] = useState<{ id: number; drop: Drop | null } | null>(null);
  /** The click that ends a drag opens nothing. */
  const justDragged = useRef(false);

  const queries = saved.data ?? [];
  const groups = groupByFolder(queries);
  const folders = groups.map((g) => g.folder).filter(Boolean);
  const toggleFolder = (folder: string) =>
    setClosedFolders((open) => {
      const next = new Set(open);
      if (!next.delete(folder)) next.add(folder);
      return next;
    });

  const placeUnder = (e: PointerEvent, id: number): Drop | null => {
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const row = under?.closest<HTMLElement>("[data-saved]");
    if (row) {
      const { top, height } = row.getBoundingClientRect();
      const lower = e.clientY > top + height / 2;
      return dropPlace(groups, id, { kind: "query", id: Number(row.dataset["saved"]), lower });
    }
    const folder = under?.closest<HTMLElement>("[data-saved-folder]")?.dataset["savedFolder"];
    return folder === undefined ? null : dropPlace(groups, id, { kind: "folder", folder });
  };
  const endDrag = (drop: Drop | null) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moving) return;
    setDragged(null);
    justDragged.current = true;
    // The click comes right after, or not at all when the pointer is over another row.
    setTimeout(() => (justDragged.current = false));
    if (drop) move.mutate({ id: d.id, ...drop });
  };
  const dragHandlers = (id: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || e.ctrlKey) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id, startY: e.clientY, moving: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moving && Math.abs(e.clientY - d.startY) < DRAG_FROM) return;
      d.moving = true;
      setDragged({ id, drop: placeUnder(e, id) });
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => endDrag(placeUnder(e, id)),
    onPointerCancel: () => endDrag(null),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== "Escape" || !drag.current?.moving) return;
      e.preventDefault();
      endDrag(null);
    },
  });
  const drop = dragged?.drop;

  if (queries.length === 0) return null;
  return (
    <>
      <SideSection id="saved" title="Saved queries" count={queries.length}>
        {groups.map((group) => {
          const open = group.folder === "" || !closedFolders.has(group.folder);
          return (
            <div key={group.folder}>
              {group.folder !== "" && (
                <button
                  type="button"
                  aria-expanded={open}
                  data-saved-folder={group.folder}
                  onClick={() => toggleFolder(group.folder)}
                  className={cn(
                    "flex w-full items-center gap-1.5 px-2 py-1 text-left text-xs hover:bg-sidebar-accent",
                    drop?.folder === group.folder &&
                      (drop.before === null || !open) &&
                      "bg-sidebar-accent",
                  )}
                >
                  <ChevronRightIcon
                    className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")}
                  />
                  <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{group.folder}</span>
                </button>
              )}
              {open &&
                group.items.map((query) => (
                  <SavedRow
                    key={query.id}
                    query={query}
                    indented={group.folder !== ""}
                    dragging={dragged?.id === query.id}
                    dropBefore={drop?.folder === group.folder && drop.before === query.id}
                    dropAfter={
                      drop?.folder === group.folder &&
                      drop.before === null &&
                      query === group.items[group.items.length - 1]
                    }
                    handlers={dragHandlers(query.id)}
                    up={nudge(groups, query.id, -1)}
                    down={nudge(groups, query.id, 1)}
                    onMove={(to) => move.mutate({ id: query.id, ...to })}
                    onOpen={() => {
                      if (!justDragged.current) openSavedQuery(query);
                    }}
                    onEdit={() => setEditing(draftFromSaved(query))}
                    onDelete={() => remove.mutate(query.id)}
                  />
                ))}
            </div>
          );
        })}
      </SideSection>

      {editing && (
        <SaveQueryDialog
          key={editing.id}
          draft={editing}
          connectionId={connectionId}
          connectionName={connectionName}
          folders={folders}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

type DragHandlers = Pick<
  ComponentProps<"button">,
  "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onKeyDown"
>;

function SavedRow({
  query,
  indented,
  dragging,
  dropBefore,
  dropAfter,
  handlers,
  up,
  down,
  onMove,
  onOpen,
  onEdit,
  onDelete,
}: {
  query: SavedQuery;
  indented: boolean;
  dragging: boolean;
  /** A line above or below: the dragged query lands there. */
  dropBefore: boolean;
  dropAfter: boolean;
  handlers: DragHandlers;
  /** One place up or down, for those who don't drag. */
  up: Drop | null;
  down: Drop | null;
  onMove: (to: Drop) => void;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          data-saved={query.id}
          title={[query.description, oneLine(query.sql, 400)].filter(Boolean).join("\n\n")}
          onClick={onOpen}
          {...handlers}
          className={cn(
            "relative flex w-full touch-none items-center gap-1.5 py-1 pr-2 text-left text-xs hover:bg-sidebar-accent focus-visible:bg-sidebar-accent focus-visible:outline-none",
            indented ? "pl-8" : "pl-3",
            dragging && "opacity-50",
            (dropBefore || dropAfter) &&
              "after:absolute after:inset-x-2 after:h-0.5 after:rounded-full after:bg-primary",
            dropBefore && "after:top-0",
            dropAfter && "after:bottom-0",
          )}
        >
          <BookmarkIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{query.name}</span>
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={onOpen}>Open in a new tab</ContextMenuItem>
        <ContextMenuItem onSelect={onEdit}>Edit details…</ContextMenuItem>
        <ContextMenuItem disabled={up === null} onSelect={() => up && onMove(up)}>
          Move up
        </ContextMenuItem>
        <ContextMenuItem disabled={down === null} onSelect={() => down && onMove(down)}>
          Move down
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
