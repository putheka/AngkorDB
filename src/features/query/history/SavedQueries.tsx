import { BookmarkIcon, ChevronRightIcon, FolderIcon } from "lucide-react";
import { useRef, useState } from "react";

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
import { dropAt, dropped, nudge, type Drop } from "@/features/query/history/savedOrigin";
import {
  useDeleteSavedQuery,
  useMoveSavedQuery,
  useSavedQueries,
} from "@/features/query/history/useHistory";
import { useSortable } from "@/lib/useSortable";
import { cn } from "@/lib/utils";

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
  /** The order after a drop, until the list comes back with it. */
  const [ordered, setOrdered] = useState<SavedQuery[] | null>(null);
  /** The place of the query that is dragged. */
  const [place, setPlace] = useState<{ id: string; to: number } | null>(null);

  const queries = ordered ?? saved.data ?? [];
  const groups = groupByFolder(queries);
  const folders = groups.map((g) => g.folder).filter(Boolean);
  const toggleFolder = (folder: string) =>
    setClosedFolders((open) => {
      const next = new Set(open);
      if (!next.delete(folder)) next.add(folder);
      return next;
    });

  const isOpen = (folder: string) => folder === "" || !closedFolders.has(folder);
  const moveTo = (id: number, drop: Drop) => {
    setOrdered(dropped(queries, id, drop));
    move.mutate({ id, ...drop }, { onSettled: () => setOrdered(null) });
  };
  const list = useRef<HTMLDivElement>(null);
  const sortable = useSortable(list, {
    axis: "y",
    onMove: (id, to) => {
      const drop = dropAt(groups, isOpen, Number(id), to);
      if (drop) moveTo(Number(id), drop);
    },
    onPlace: setPlace,
  });
  const drop = place && dropAt(groups, isOpen, Number(place.id), place.to);

  if (queries.length === 0) return null;
  return (
    <>
      <SideSection
        id="saved"
        title="Saved queries"
        count={queries.length}
        list={list}
        {...sortable}
      >
        {groups.map((group) => {
          const open = isOpen(group.folder);
          return (
            <div key={group.folder}>
              {group.folder !== "" && (
                <button
                  type="button"
                  aria-expanded={open}
                  data-sort={`folder:${group.folder}`}
                  data-sort-fixed
                  onClick={() => toggleFolder(group.folder)}
                  className={cn(
                    "flex w-full items-center gap-1.5 px-2 py-1 text-left text-xs hover:bg-sidebar-accent",
                    // It says so where the query lands: a closed folder has no rows to show it.
                    drop?.folder === group.folder && "bg-sidebar-accent",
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
                    up={nudge(groups, query.id, -1)}
                    down={nudge(groups, query.id, 1)}
                    onMove={(to) => moveTo(query.id, to)}
                    onOpen={() => openSavedQuery(query)}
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

function SavedRow({
  query,
  indented,
  up,
  down,
  onMove,
  onOpen,
  onEdit,
  onDelete,
}: {
  query: SavedQuery;
  indented: boolean;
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
          data-sort={query.id}
          title={[query.description, oneLine(query.sql, 400)].filter(Boolean).join("\n\n")}
          onClick={onOpen}
          className={cn(
            "flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs hover:bg-sidebar-accent focus-visible:bg-sidebar-accent focus-visible:outline-none data-lifted:relative data-lifted:z-10 data-lifted:bg-sidebar-accent data-lifted:shadow-md",
            indented ? "pl-8" : "pl-3",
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
          Delete query
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
