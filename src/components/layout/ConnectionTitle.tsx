import { useQuery } from "@tanstack/react-query";
import {
  ActivityIcon,
  CheckIcon,
  ChevronDownIcon,
  DatabaseIcon,
  PlugZapIcon,
  PlusIcon,
  ShieldIcon,
} from "lucide-react";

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
import { environmentTag } from "@/features/connections/environment";
import { SAFE_MODE_INFO } from "@/features/connections/safeMode";
import { useConnections } from "@/features/connections/useConnections";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { commands } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

const TAG_STYLE: Record<ColorTag, string> = {
  none: "bg-muted text-muted-foreground",
  green: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  yellow: "bg-amber-400/20 text-amber-700 dark:text-amber-400",
  red: "bg-red-500/15 text-red-700 dark:text-red-400",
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

/**
 * The toolbar's connection pill: which server and database you are in, a coloured tag so a
 * production connection can't be mistaken for a local one, what safe mode does about writes, and
 * whether the connection was lost. It opens the menu of everything about the connection: the
 * others that are open, server activity, roles, another database, disconnect.
 */
export function ConnectionTitle() {
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const openIds = useSessionStore((s) => s.openIds);
  const version = useSessionStore((s) => s.serverVersion);
  const database = useCurrentDatabase((s) => (activeId ? s.byConnection[activeId] : undefined));
  const { data: connections = [] } = useConnections();
  const connection = connections.find((c) => c.id === activeId);
  // Asking also checks the connection when it has been idle, and replaces it if it was lost
  // (the laptop slept, the network changed): it is already back when the next query runs.
  const health = useQuery({
    queryKey: ["connection-health", activeId],
    queryFn: () => commands.connectionHealth(activeId ?? ""),
    enabled: activeId !== null,
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
    retry: false,
  });
  if (!connection) return <span className="pointer-events-none">AngkorDB</span>;

  const parts = [
    { text: version ? `PostgreSQL ${version}` : "", wide: true },
    { text: database ?? connection.database, wide: false },
  ].filter((part) => part.text !== "");
  const safe = SAFE_MODE_INFO[connection.safeMode];
  const SafeIcon = safe.icon;
  const reconnects = health.data?.reconnects ?? 0;
  const open = openIds
    .map((id) => connections.find((c) => c.id === id))
    .filter((c): c is ConnectionConfig => c !== undefined);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="Connection"
          aria-label={`${connection.name}, ${parts.map((p) => p.text).join(", ")}. Connection menu`}
          className="flex max-w-[40%] min-w-0 shrink items-center gap-2 rounded-md bg-muted/60 px-3 py-1 text-xs font-medium text-foreground hover:bg-muted"
        >
          <EnvTag connection={connection} />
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
          {connection.safeMode !== "off" && (
            <span
              title={`Safe mode: ${safe.label}`}
              className="flex shrink-0 items-center gap-1 rounded border px-1.5 text-[10px] font-medium text-foreground"
            >
              <SafeIcon className="size-3" />
              <span className="@max-[72rem]/toolbar:hidden">{safe.label}</span>
            </span>
          )}
          {health.data?.reconnecting && (
            <span
              role="status"
              className="flex shrink-0 items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400"
              title="The connection was lost. A new one is being made."
            >
              <span className="size-1.5 animate-pulse rounded-full bg-current" />
              Reconnecting…
            </span>
          )}
          {!health.data?.reconnecting && reconnects > 0 && (
            <span
              className="shrink-0 text-[10px] opacity-60"
              title="The connection was lost and made again without you doing anything."
            >
              Reconnected{reconnects > 1 ? ` ×${reconnects}` : ""}
            </span>
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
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
