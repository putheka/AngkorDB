import { AppWindowIcon, CopyIcon, PencilIcon, PlugIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import type { ColorTag, ConnectionConfig } from "@/bindings";
import { BusyLabel } from "@/components/BusyLabel";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ConnectionIcon } from "@/features/connections/ConnectionIcon";
import { describeConnection } from "@/features/connections/form";
import { SAFE_MODE_INFO } from "@/features/connections/safeMode";
import { relativeTime } from "@/features/grid/pretty";
import { cn } from "@/lib/utils";

/** The environment's band down the left edge, and a wash of the same color behind the row. */
const BAND: Record<ColorTag, string> = {
  none: "before:bg-muted-foreground/30",
  green: "bg-success-solid/5 before:bg-success-solid",
  yellow: "bg-warning-solid/8 before:bg-warning-solid",
  red: "border-danger-solid/50 bg-danger-solid/12 before:bg-danger-solid",
};

interface ConnectionRowProps {
  connection: ConnectionConfig;
  selected: boolean;
  /** Connected in this window. */
  open: boolean;
  connecting: boolean;
  /** Another connection is being opened. */
  disabled: boolean;
  openedAt: number | undefined;
  onSelect: () => void;
  onConnect: () => void;
  /** Open it in a window of its own, so what is open here stays. */
  onConnectInNewWindow: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function SafeModeIcon({ mode }: { mode: ConnectionConfig["safeMode"] }) {
  const { icon: Icon, label } = SAFE_MODE_INFO[mode];
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-label={label} />;
}

export function ConnectionRow(props: ConnectionRowProps) {
  const { connection, selected, open, connecting, disabled, openedAt } = props;
  // Read once when the row appears: "3 days ago" doesn't need a clock.
  const [now] = useState(() => Date.now());
  const ago = openedAt ? relativeTime(new Date(openedAt).toISOString(), now) : null;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li
          data-connection={connection.id}
          className={cn(
            "group relative flex items-center gap-1 overflow-hidden rounded-lg border pr-2 before:absolute before:inset-y-0 before:left-0 before:w-1",
            BAND[connection.color],
            selected && "ring-2 ring-ring",
          )}
        >
          <button
            type="button"
            disabled={disabled}
            aria-current={selected}
            onClick={props.onSelect}
            onDoubleClick={props.onConnect}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                props.onConnect();
              }
            }}
            className="flex min-w-0 flex-1 items-center gap-3 py-2 pr-2 pl-4 text-left outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
          >
            <ConnectionIcon
              color={connection.color}
              open={open}
              className="size-9 rounded-lg [&_svg]:size-5"
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[15px] font-semibold">{connection.name}</span>
                {connection.safeMode !== "off" && <SafeModeIcon mode={connection.safeMode} />}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {describeConnection(connection)}
              </span>
            </span>
            {ago && (
              <span className="shrink-0 text-xs text-muted-foreground" title="Last opened">
                {ago}
              </span>
            )}
          </button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Edit ${connection.name}`}
            disabled={disabled}
            onClick={props.onEdit}
            className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
          >
            <PencilIcon />
          </Button>
          {(selected || connecting) && (
            <Button size="sm" disabled={disabled} onClick={props.onConnect}>
              <BusyLabel busy={connecting} working="Connecting…">
                Connect
              </BusyLabel>
            </Button>
          )}
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={props.onConnect} disabled={disabled}>
          <PlugIcon /> Connect
        </ContextMenuItem>
        <ContextMenuItem onSelect={props.onConnectInNewWindow}>
          <AppWindowIcon /> Open in New Window
        </ContextMenuItem>
        <ContextMenuItem onSelect={props.onEdit}>
          <PencilIcon /> Edit…
        </ContextMenuItem>
        <ContextMenuItem onSelect={props.onDuplicate}>
          <CopyIcon /> Duplicate
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={props.onDelete}>
          <Trash2Icon /> Delete…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
