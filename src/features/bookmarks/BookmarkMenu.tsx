import {
  BookmarkIcon,
  BookmarkPlusIcon,
  CheckIcon,
  PencilIcon,
  SquareTerminalIcon,
  Table2Icon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  deleteBookmark,
  leaveBookmark,
  openArrangementAsSql,
  openBookmark,
} from "@/features/bookmarks/actions";
import { describeArrangement, suggestName } from "@/features/bookmarks/bookmark";
import { BookmarkDialog } from "@/features/bookmarks/BookmarkDialog";
import { useTabBookmark } from "@/features/bookmarks/useTabBookmark";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { useShortcut } from "@/features/shortcuts/registry";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { useBookmarkStore } from "@/stores/bookmarks";
import type { TableTab } from "@/stores/tabs";

/**
 * The bookmarks of the table in front: which one it is on, whether it was changed since, and what
 * can be done about it.
 */
export function BookmarkMenu({ connectionId, tab }: { connectionId: string; tab: TableTab }) {
  const state = useTabBookmark(connectionId, tab);
  const { bookmark, changed, ofTable, current, names, kindOf, known } = state;
  const [asking, setAsking] = useState<"new" | "rename" | null>(null);
  const others = ofTable.filter((b) => asking === "new" || b.id !== bookmark?.id);

  useShortcut("table.bookmark", () => setAsking("new"), { enabled: known });

  const update = () => {
    state.saveChanges();
    if (bookmark) notify(`Updated ${bookmark.name}`, { id: "bookmark" });
  };

  return (
    <>
      <div className={cn("flex items-center", bookmark ? "min-w-16" : "shrink-0")}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant={bookmark ? "secondary" : "ghost"}
              size="sm"
              aria-label={
                bookmark
                  ? `Bookmark: ${bookmark.name}${changed ? ", changed" : ""}`
                  : "Bookmarks of this table"
              }
              title={bookmark?.name ?? "Bookmarks: keep this filter, sort and columns"}
              data-shortcut="table.bookmark"
              className={cn(bookmark && "min-w-0 shrink")}
            >
              <BookmarkIcon className={cn(bookmark && "fill-current text-primary")} />
              {/* The name of the one it is on matters more than the word on the button. */}
              <span
                className={
                  bookmark
                    ? "max-w-48 min-w-0 truncate @max-[30rem]/toolbar:hidden"
                    : "@max-[46rem]/toolbar:hidden"
                }
              >
                {bookmark?.name ?? "Bookmark"}
              </span>
              {changed && (
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning-solid" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            {bookmark && changed && (
              <DropdownMenuItem onSelect={update}>
                <CheckIcon />
                Update bookmark
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={!known} onSelect={() => setAsking("new")}>
              <BookmarkPlusIcon />
              {bookmark ? "Save as new…" : "Save as a bookmark…"}
              <DropdownMenuShortcut>
                <Shortcut id="table.bookmark" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!known}
              onSelect={() => openArrangementAsSql(tab, current, names)}
            >
              <SquareTerminalIcon />
              Open as SQL
            </DropdownMenuItem>
            {bookmark && (
              <>
                <DropdownMenuItem onSelect={() => leaveBookmark(tab)}>
                  <Table2Icon />
                  Show the whole table
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setAsking("rename")}>
                  <PencilIcon />
                  Rename…
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => deleteBookmark(connectionId, bookmark)}
                >
                  <Trash2Icon />
                  Delete bookmark
                </DropdownMenuItem>
              </>
            )}
            {ofTable.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Bookmarks of {tab.name}</DropdownMenuLabel>
                {ofTable.map((b) => (
                  <DropdownMenuItem
                    key={b.id}
                    title={b.name}
                    onSelect={() => openBookmark(connectionId, b)}
                  >
                    <BookmarkIcon className={cn(b.id === bookmark?.id && "fill-current")} />
                    <span className="truncate">{b.name}</span>
                    {b.id === bookmark?.id && (
                      <span className="ml-auto text-xs text-muted-foreground">
                        {changed ? "changed" : "open"}
                      </span>
                    )}
                  </DropdownMenuItem>
                ))}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {changed && (
          <Button
            variant="ghost"
            size="sm"
            className="@max-[46rem]/toolbar:hidden"
            onClick={update}
          >
            Update
          </Button>
        )}
      </div>

      {asking && (
        <BookmarkDialog
          key={asking}
          title={asking === "new" ? `Bookmark ${tab.name}` : "Rename bookmark"}
          verb={asking === "new" ? "Save bookmark" : "Rename"}
          start={
            asking === "new"
              ? suggestName(
                  tab.name,
                  current,
                  kindOf,
                  ofTable.map((b) => b.name),
                )
              : (bookmark?.name ?? "")
          }
          {...(asking === "new" ? { about: describeArrangement(current, names, kindOf) } : {})}
          taken={others.map((b) => b.name)}
          onSave={(name) => {
            if (asking === "new") {
              state.saveNew(name);
              notify(`Saved ${name}`, { id: "bookmark" });
            } else if (bookmark) {
              useBookmarkStore.getState().save(connectionId, { ...bookmark, name });
            }
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}
