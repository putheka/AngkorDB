import {
  ActivityIcon,
  CheckIcon,
  DatabaseIcon,
  LockIcon,
  PlugZapIcon,
  PlusIcon,
  ShieldIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import type { ConnectionConfig } from "@/bindings";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EnvTag } from "@/features/connections/EnvTag";
import { useLink } from "@/features/connections/link/linkStore";
import { useConnections } from "@/features/connections/useConnections";
import { useFrontConnection } from "@/features/connections/useFrontConnection";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { cn } from "@/lib/utils";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

/** Nothing can be written on this connection: said in words, beside where it runs. */
export function ReadOnlyTag({ className }: { className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-1 text-foreground", className)}>
      <LockIcon className="size-3" />
      Read-only
    </span>
  );
}

/**
 * The menu of everything about the connection: the others that are open, server activity, roles,
 * another database, disconnect. `children` is the button that opens it.
 */
export function ConnectionMenu({ children }: { children: ReactNode }) {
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
