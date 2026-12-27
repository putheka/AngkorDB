import {
  ChevronRightIcon,
  ChevronsUpDownIcon,
  DatabaseIcon,
  FolderIcon,
  FolderOpenIcon,
  Loader2Icon,
  PlugIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import type { ColorTag, ConnectionConfig } from "@/bindings";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ColorDot } from "@/features/connections/ColorDot";
import { ConnectionIcon } from "@/features/connections/ConnectionIcon";
import { describeConnection } from "@/features/connections/form";
import { SAFE_MODE_INFO } from "@/features/connections/safeMode";
import { pillClass, rowClass } from "@/features/explorer/rowStyle";
import { cn } from "@/lib/utils";

/** The arrow in front of a line that opens. It is its own target, so it works without selecting. */
export function Chevron({ open, onToggle }: { open: boolean; onToggle?: () => void }) {
  return (
    <span
      aria-hidden
      onClick={
        onToggle &&
        ((e) => {
          e.stopPropagation();
          onToggle();
        })
      }
      className="-m-1 shrink-0 p-1 text-muted-foreground group-hover/row:text-foreground"
    >
      <ChevronRightIcon className={cn("size-3.5", open && "rotate-90")} />
    </span>
  );
}

export function EnvironmentRow({
  label,
  color,
  count,
  collapsed,
  cursor,
  onToggle,
}: {
  label: string;
  color: ColorTag;
  count: number;
  collapsed: boolean;
  cursor: boolean;
  onToggle: () => void;
}) {
  return (
    <div onClick={onToggle} className={rowClass({ cursor, className: "pl-1.5" })}>
      <Chevron open={!collapsed} />
      <ColorDot color={color} className="size-2" />
      <span className="truncate text-xs font-semibold text-muted-foreground">{label}</span>
      <span className={pillClass}>{count}</span>
    </div>
  );
}

export interface ConnectionActions {
  /** Bring it to the front, connecting first if it is not open. */
  onOpen: () => void;
  onDisconnect: () => void;
  onNewWindow: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export function ConnectionLine({
  connection,
  active,
  front,
  open,
  expanded,
  busy,
  disabled,
  cursor,
  onToggle,
  onSelect,
  actions,
}: {
  connection: ConnectionConfig;
  /** The connection the window is showing. */
  active: boolean;
  /** Nothing below it is the front tab, so the tint is on the connection itself. */
  front: boolean;
  open: boolean;
  expanded: boolean;
  busy: boolean;
  /** Another connection is being opened. */
  disabled: boolean;
  cursor: boolean;
  onToggle: () => void;
  onSelect: () => void;
  actions: ConnectionActions;
}) {
  const safe = SAFE_MODE_INFO[connection.safeMode];
  const SafeIcon = safe.icon;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          title={`${connection.name}\n${describeConnection(connection)}`}
          onClick={() => {
            onSelect();
            // A closed connection takes a double-click: a stray click must not reach production.
            if (active) onToggle();
            else if (open) actions.onOpen();
          }}
          onDoubleClick={() => !open && !disabled && actions.onOpen()}
          className={rowClass({ front, cursor, className: "pl-3.5" })}
        >
          <Chevron
            open={expanded}
            onToggle={() => (active ? onToggle() : !disabled && actions.onOpen())}
          />
          <ConnectionIcon color={connection.color} open={open} />
          <span className={cn("min-w-0 truncate", active ? "font-semibold" : "font-medium")}>
            {connection.name}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {busy ? (
              <Loader2Icon
                aria-label="Connecting"
                className="size-3.5 animate-spin text-muted-foreground"
              />
            ) : (
              !open && (
                <button
                  type="button"
                  tabIndex={-1}
                  disabled={disabled}
                  aria-label={`Connect to ${connection.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.onOpen();
                  }}
                  className="hidden items-center gap-1 rounded-full bg-primary px-2 text-[10.5px] leading-[18px] font-semibold text-primary-foreground group-hover/row:flex disabled:opacity-50"
                >
                  <PlugIcon className="size-3" />
                  Connect
                </button>
              )
            )}
            {connection.safeMode === "read-only" ? (
              <span
                title={safe.label}
                className="rounded-full border bg-muted/50 px-1.5 text-[10.5px] leading-4 font-semibold text-muted-foreground"
              >
                RO
              </span>
            ) : (
              connection.safeMode !== "off" && (
                <span title={safe.label} className="text-muted-foreground">
                  <SafeIcon className="size-3.5" />
                </span>
              )
            )}
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {!active && (
          <ContextMenuItem disabled={disabled} onSelect={actions.onOpen}>
            {open ? "Bring to front" : "Connect"}
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={actions.onNewWindow}>Open in new window</ContextMenuItem>
        {open && <ContextMenuItem onSelect={actions.onDisconnect}>Disconnect</ContextMenuItem>}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={actions.onEdit}>Edit…</ContextMenuItem>
        <ContextMenuItem onSelect={actions.onDuplicate}>Duplicate</ContextMenuItem>
        <ContextMenuItem variant="destructive" onSelect={actions.onDelete}>
          Delete…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The database being browsed. Pressing it lists the others. */
export function DatabaseLine({
  name,
  count,
  cursor,
  onSwitch,
  menu,
}: {
  name: string;
  count: number;
  cursor: boolean;
  onSwitch: () => void;
  menu: ReactNode;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          title="Switch database"
          onClick={onSwitch}
          className={rowClass({ cursor, className: "pl-9" })}
        >
          <DatabaseIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate font-medium">{name}</span>
          <span className={cn(pillClass, "flex items-center gap-1")}>
            {count > 1 && count}
            <ChevronsUpDownIcon className="size-2.5" />
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>{menu}</ContextMenuContent>
    </ContextMenu>
  );
}

export function SchemaLine({
  name,
  expanded,
  current,
  cursor,
  onOpen,
  menu,
}: {
  name: string;
  expanded: boolean;
  current: boolean;
  cursor: boolean;
  onOpen: () => void;
  menu: ReactNode;
}) {
  const Icon = expanded ? FolderOpenIcon : FolderIcon;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div onClick={onOpen} className={rowClass({ cursor, className: "pl-9" })}>
          <Chevron open={expanded} />
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className={cn("min-w-0 truncate", !current && "text-muted-foreground")}>
            {name}
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>{menu}</ContextMenuContent>
    </ContextMenu>
  );
}

/** A collapsible heading over one kind of object: `Tables 12`. */
export function GroupLine({
  label,
  count,
  collapsed,
  cursor,
  onToggle,
}: {
  label: string;
  count: number;
  collapsed: boolean;
  cursor: boolean;
  onToggle: () => void;
}) {
  return (
    <div onClick={onToggle} className={rowClass({ cursor, className: "pl-12" })}>
      <Chevron open={!collapsed} />
      <span className="min-w-0 truncate">{label}</span>
      <span className={cn(pillClass, "border-transparent bg-transparent")}>{count}</span>
    </div>
  );
}
