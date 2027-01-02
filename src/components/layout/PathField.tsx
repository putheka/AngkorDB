import { EllipsisIcon, LockIcon, SearchIcon } from "lucide-react";
import { Suspense, useState, type ReactNode } from "react";

import { ConnectionMenu, ReadOnlyTag } from "@/components/layout/ConnectionMenu";
import type { PathLevel } from "@/components/layout/PathPicker";
import { pathOf } from "@/components/layout/tabPath";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ColorDot } from "@/features/connections/ColorDot";
import { isCareful } from "@/features/connections/environment";
import { SAFE_MODE_INFO } from "@/features/connections/safeMode";
import { useFrontConnection } from "@/features/connections/useFrontConnection";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { useCurrentSchema, useSwitchDatabase } from "@/features/sidebar/useSchema";
import { errorMessage } from "@/lib/errors";
import { lazyNamed } from "@/lib/lazyNamed";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { usePaletteStore } from "@/stores/palette";
import { useTabsStore } from "@/stores/tabs";

const PathPicker = lazyNamed(() => import("@/components/layout/PathPicker"), "PathPicker");

const PART =
  "flex h-5 min-w-0 items-center gap-1.5 rounded px-1.5 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground";
/** Below this width the connection is a dot and "…". The database stays: it must not be mistaken. */
const WIDE_ONLY = "@max-[26rem]/path:hidden";
const NARROW_ONLY = "@min-[26rem]/path:hidden";

function Slash() {
  return (
    <span aria-hidden className="shrink-0 opacity-50">
      /
    </span>
  );
}

/** One part of the path; a click lists what is beside it. */
function Part({
  what,
  name,
  className,
  children,
}: {
  /** What kind of part it is, for VoiceOver. */
  what: string;
  name: string;
  className?: string;
  /** The list; it gets what closes it. */
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`${what} ${name}, change`}
        title={name}
        className={cn(PART, className)}
      >
        <span className="truncate">{name}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Suspense fallback={<div className="h-24" />}>{children(() => setOpen(false))}</Suspense>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Where you are, and the way to somewhere else (ANG-154): the connection, the database, the schema
 * and the table of the tab in front. Each part lists what is beside it; the rest of the field is
 * the search. A connection to be careful with (production) has a red edge.
 */
export function PathField() {
  const front = useFrontConnection();
  const id = front?.connection.id ?? null;
  const tab = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeId));
  const { schema: browsed } = useCurrentSchema(id);
  const switchDatabase = useSwitchDatabase(id ?? "");
  if (!front) return null;

  const { connection, database } = front;
  const { schema, object } = pathOf(tab, browsed);
  const readOnly = connection.safeMode === "read-only";
  const safe = SAFE_MODE_INFO[connection.safeMode];

  const list = (level: PathLevel, current: string | null) => (close: () => void) => (
    <PathPicker
      connectionId={connection.id}
      level={level}
      schema={schema}
      current={current}
      onClose={close}
      onDatabase={(name) => {
        close();
        if (name === database) return;
        switchDatabase.mutate(name, {
          onError: (e) =>
            notify(`Could not switch to ${name}`, { description: errorMessage(e), failed: true }),
        });
      }}
    />
  );

  return (
    <div
      role="group"
      aria-label="Where you are"
      // The search opens on top of this field (PaletteFrame).
      data-search-field
      className={cn(
        "@container/path flex h-7 min-w-0 flex-1 items-center rounded-lg border bg-background pl-1 text-xs",
        isCareful(connection) && "border-danger-solid/50",
      )}
    >
      <ConnectionMenu>
        <button
          type="button"
          aria-label={`${connection.name}${readOnly ? ", read-only" : ""}. Connection menu`}
          title={connection.name}
          className={cn(PART, "max-w-52 shrink-[1.5] @max-[26rem]/path:shrink-0")}
        >
          <ColorDot color={connection.color} className="size-2" />
          <span className={cn("truncate", WIDE_ONLY)}>{connection.name}</span>
          {readOnly ? (
            <>
              <ReadOnlyTag className={WIDE_ONLY} />
              <LockIcon className={cn("size-3 text-foreground", NARROW_ONLY)} />
            </>
          ) : (
            connection.safeMode !== "off" && (
              <span title={`Safe mode: ${safe.label}`} className="shrink-0">
                <safe.icon className="size-3.5" />
              </span>
            )
          )}
          <EllipsisIcon className={cn("size-3.5 shrink-0", NARROW_ONLY)} />
        </button>
      </ConnectionMenu>

      <Slash />
      <Part what="Database" name={database} className="max-w-44">
        {list("database", database)}
      </Part>
      {schema && (
        <>
          <Slash />
          <Part what="Schema" name={schema} className="max-w-36 shrink-[0.1]">
            {list("schema", schema)}
          </Part>
        </>
      )}
      {object && (
        <>
          <Slash />
          {/* Cut first when it is tight: the tab says it too. */}
          <Part what="Table" name={object.name} className="min-w-16 shrink-[3] text-foreground">
            {list("object", object.name)}
          </Part>
        </>
      )}

      <button
        type="button"
        data-shortcut="app.commands"
        aria-label="Search"
        onClick={() => usePaletteStore.getState().open("all")}
        className="ml-1 flex h-full min-w-fit flex-1 items-center justify-end gap-1.5 rounded-r-lg pr-2.5 pl-2 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <SearchIcon className="size-3.5 shrink-0" />
        <span className="shrink-0 text-2xs">
          <Shortcut id="app.commands" />
        </span>
      </button>
    </div>
  );
}
