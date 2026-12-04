import type { ColorTag } from "@/bindings";
import { ColorDot } from "@/features/connections/ColorDot";
import { environmentTag } from "@/features/connections/environment";
import { useConnections } from "@/features/connections/useConnections";
import { cn } from "@/lib/utils";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";

const TAG_STYLE: Record<ColorTag, string> = {
  none: "bg-muted text-muted-foreground",
  green: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  yellow: "bg-amber-400/20 text-amber-700 dark:text-amber-400",
  red: "bg-red-500/15 text-red-700 dark:text-red-400",
};

/**
 * The toolbar's connection pill: which server and database you are in, and a coloured tag so a
 * production connection can't be mistaken for a local one. Click it to find a table (⌘P); the
 * table in front is named by its tab.
 */
export function ConnectionTitle() {
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const version = useSessionStore((s) => s.serverVersion);
  const database = useCurrentDatabase((s) => (activeId ? s.byConnection[activeId] : undefined));
  const { data: connections = [] } = useConnections();
  const connection = connections.find((c) => c.id === activeId);
  if (!connection) return <span className="pointer-events-none">AngkorDB</span>;

  const tag = environmentTag(connection);
  const parts = [
    { text: version ? `PostgreSQL ${version}` : "", wide: true },
    { text: database ?? connection.database, wide: false },
  ].filter((part) => part.text !== "");

  return (
    <button
      type="button"
      onClick={() => usePaletteStore.getState().open("objects")}
      title="Find a table"
      aria-label={`${connection.name}, ${parts.map((p) => p.text).join(", ")}. Find a table`}
      className="flex max-w-[40%] min-w-0 shrink items-center gap-2 rounded-md bg-muted/60 px-3 py-1 text-xs font-medium text-foreground hover:bg-muted"
    >
      {tag ? (
        <span
          className={cn("shrink-0 rounded px-1.5 text-[10px] font-semibold", TAG_STYLE[tag.color])}
        >
          {tag.label}
        </span>
      ) : (
        <ColorDot color={connection.color} className="size-2" />
      )}
      <span className="truncate">{connection.name}</span>
      {parts.map((part) => (
        <span
          key={part.text}
          className={cn(
            "flex min-w-0 items-center gap-2 text-muted-foreground",
            part.wide && "@max-[72rem]/toolbar:hidden",
          )}
        >
          <span aria-hidden>·</span>
          <span className="truncate">{part.text}</span>
        </span>
      ))}
    </button>
  );
}
