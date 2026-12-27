import { ArrowRightToLineIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { DbObject } from "@/bindings";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { findRow } from "@/features/palette/jumpToRow";
import { parseRowJump } from "@/features/palette/rowJump";
import { useAllObjects } from "@/features/palette/useAllObjects";
import { isOpenable } from "@/features/sidebar/treeRows";
import { errorMessage } from "@/lib/errors";
import { usePaletteStore } from "@/stores/palette";

/** "Open the row" for a query like `users 42`, listed above everything else. */
export function RowJumpResults({
  connectionId,
  query,
  onError,
}: {
  connectionId: string;
  query: string;
  onError: (message: string | null) => void;
}) {
  const close = usePaletteStore((s) => s.close);
  const { objects } = useAllObjects(connectionId);
  const [looking, setLooking] = useState(false);
  const busy = useRef(false);
  // What is typed now, and `null` once this palette has closed: an answer to an older question
  // must not open anything.
  const asked = useRef<string | null>(query);
  useEffect(() => {
    asked.current = query;
    return () => {
      asked.current = null;
    };
  }, [query]);

  const jump = parseRowJump(query);
  if (!jump) return null;
  const tables = objects.filter(
    (o) =>
      isOpenable(o.kind) &&
      o.name.toLowerCase() === jump.table.toLowerCase() &&
      (jump.schema === null || o.schema === jump.schema),
  );
  if (tables.length === 0) return null;

  const choose = async (object: DbObject) => {
    if (busy.current) return;
    busy.current = true;
    setLooking(true);
    onError(null);
    try {
      const found = await findRow(connectionId, object, jump.rest);
      if (asked.current !== query) return;
      if ("error" in found) onError(found.error);
      else {
        close();
        found.open();
      }
    } catch (error) {
      onError(errorMessage(error));
    } finally {
      busy.current = false;
      setLooking(false);
    }
  };

  return (
    <CommandGroup heading="Row">
      {tables.map((o) => (
        <CommandItem key={o.oid} value={`row:${o.oid}`} onSelect={() => void choose(o)}>
          <ArrowRightToLineIcon className="text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">
            Open the row <span className="font-medium">{jump.rest}</span> in {o.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {looking ? "Looking…" : o.schema}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
