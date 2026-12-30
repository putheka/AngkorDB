import {
  ActivityIcon,
  CheckIcon,
  ChevronDownIcon,
  DatabaseIcon,
  LockIcon,
  PlugZapIcon,
  PlusIcon,
  ShieldIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import type { ColorTag, ConnectionConfig } from "@/bindings";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ColorDot } from "@/features/connections/ColorDot";
import { environmentTag, isCareful } from "@/features/connections/environment";
import { useLink } from "@/features/connections/link/linkStore";
import { SAFE_MODE_INFO } from "@/features/connections/safeMode";
import { useConnections } from "@/features/connections/useConnections";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { cn } from "@/lib/utils";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

const TAG_STYLE: Record<ColorTag, string> = {
  none: "bg-muted text-muted-foreground",
  green: "bg-success-solid/15 text-success",
  yellow: "bg-warning-solid/20 text-warning",
  red: "bg-danger-solid/15 text-danger ring-1 ring-danger-solid/50 ring-inset",
};

/** The group in capitals, coloured like the connection; a dot when it has no group. */
function EnvTag({ connection }: { connection: ConnectionConfig }) {
  const tag = environmentTag(connection);
  if (!tag) return <ColorDot color={connection.color} className="size-2" />;
  return (
    <span className={cn("shrink-0 rounded px-1.5 text-[10px] font-semibold", TAG_STYLE[tag.color])}>
      {tag.label}
    </span>
  );
}

/** Nothing can be written on this connection: said in words, beside where it runs. */
function ReadOnlyTag({ className }: { className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-1 text-foreground", className)}>
      <LockIcon className="size-3" />
      Read only
    </span>
  );
}

/**
 * The menu of everything about the connection: the others that are open, server activity, roles,
 * another database, disconnect. `children` is the button that opens it.
 */
function ConnectionMenu({ children }: { children: ReactNode }) {
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const openIds = useSessionStore((s) => s.openIds);
  const { data: connections = [] } = useConnections();
  const open = openIds
    .map((id) => connections.find((c) => c.id === id))
    .filter((c): c is ConnectionConfig => c !== undefined);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        <DropdownMenuLabel>Open connections</DropdownMenuLabel>
        {open.map((c) => (
          <DropdownMenuItem
            key={c.id}
            onSelect={() => void useSessionStore.getState().activate(c.id)}
          >
            <EnvTag connection={c} />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {c.id === activeId && <CheckIcon className="text-muted-foreground" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => void useSessionStore.getState().showConnections()}>
          <PlusIcon />
          Other connections…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => usePaletteStore.getState().open("databases")}>
          <DatabaseIcon />
          Switch database…
          <DropdownMenuShortcut>
            <Shortcut id="app.databases" />
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useTabsStore.getState().openActivity()}>
          <ActivityIcon />
          Server activity
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useTabsStore.getState().openRoles()}>
          <ShieldIcon />
          Roles and privileges
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => void useSessionStore.getState().disconnect()}
        >
          <PlugZapIcon />
          Disconnect
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useFrontConnection() {
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const { data: connections = [] } = useConnections();
  const database = useCurrentDatabase((s) => (activeId ? s.byConnection[activeId] : undefined));
  const connection = connections.find((c) => c.id === activeId);
  return connection ? { connection, database: database ?? connection.database } : null;
}

/**
 * Where this tab runs: the server and the database, at the end of the tab's toolbar. A connection
 * to be careful with (production) has a red edge, so it can't be mistaken for a local one.
 */
export function ConnectionChip() {
  const front = useFrontConnection();
  if (!front) return null;
  const { connection, database } = front;
  const safe = SAFE_MODE_INFO[connection.safeMode];
  const SafeIcon = safe.icon;
  return (
    <ConnectionMenu>
      <button
        type="button"
        aria-label={`${connection.name}, ${database}${connection.safeMode === "read-only" ? ", read only" : ""}. Connection menu`}
        className={cn(
          "flex h-7 max-w-72 min-w-0 shrink items-center gap-1.5 rounded-lg border bg-muted/40 px-2.5 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
          isCareful(connection) && "border-danger-solid/50",
        )}
      >
        <ColorDot color={connection.color} className="size-2" />
        <span className="truncate text-muted-foreground @max-[52rem]/toolbar:hidden">
          {connection.name}
        </span>
        <DatabaseIcon className="size-3.5 shrink-0 text-muted-foreground @max-[30rem]/toolbar:hidden" />
        <span className="truncate">{database}</span>
        {connection.safeMode === "read-only" ? (
          <ReadOnlyTag />
        ) : (
          connection.safeMode !== "off" && (
            <span title={`Safe mode: ${safe.label}`} className="shrink-0 text-muted-foreground">
              <SafeIcon className="size-3.5" />
            </span>
          )
        )}
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </ConnectionMenu>
  );
}

/** The front connection in the status bar: its name, its environment, whether it was lost. */
export function ConnectionStatus() {
  const front = useFrontConnection();
  const lost = useLink((s) => s.link.state === "lost");
  const reconnects = useLink((s) => s.reconnects);
  if (!front) return null;
  return (
    <>
      <ConnectionMenu>
        <button
          type="button"
          aria-label={`${front.connection.name}${front.connection.safeMode === "read-only" ? ", read only" : ""}. Connection menu`}
          className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{front.connection.name}</span>
          <EnvTag connection={front.connection} />
          {front.connection.safeMode === "read-only" && <ReadOnlyTag />}
        </button>
      </ConnectionMenu>
      {lost ? (
        <span className="flex shrink-0 items-center gap-1.5 text-warning">
          <span aria-hidden className="size-1.5 rounded-full bg-current" />
          Offline
        </span>
      ) : (
        reconnects > 0 && (
          <span
            className="shrink-0"
            title="The connection was lost and made again without you doing anything."
          >
            Reconnected{reconnects > 1 ? ` ×${reconnects}` : ""}
          </span>
        )
      )}
    </>
  );
}
