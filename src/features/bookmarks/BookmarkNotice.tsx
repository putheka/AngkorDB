import { BookmarkXIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { describeMissing } from "@/features/bookmarks/bookmark";
import { useTabBookmark } from "@/features/bookmarks/useTabBookmark";
import type { TableTab } from "@/stores/tabs";

/** A bookmark about columns the table no longer has: which ones, and how to settle it. */
export function BookmarkNotice({ connectionId, tab }: { connectionId: string; tab: TableTab }) {
  const { missing, saveChanges } = useTabBookmark(connectionId, tab);
  if (missing.length === 0) return null;
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-2 border-b bg-warning-solid/10 px-3 py-1 text-xs"
    >
      <BookmarkXIcon className="size-3.5 shrink-0 text-warning" />
      <span className="min-w-0">{describeMissing(missing)}</span>
      <Button size="xs" variant="ghost" className="shrink-0" onClick={saveChanges}>
        Update bookmark
      </Button>
    </div>
  );
}
