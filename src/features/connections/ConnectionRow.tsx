import {
  AppWindowIcon,
  CopyIcon,
  Loader2Icon,
  PencilIcon,
  PlugIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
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
  /** It is being opened. */
  connecting: boolean;
  /** What it is waiting for, once opening it takes long enough to notice. */
  waiting: string | null;
  /** Why it could not be opened the last time. */
  failure: string | undefined;
  openedAt: number | undefined;
  onSelect: () => void;
  onConnect: () => void;
  onCancel: () => void;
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
  const { connection, selected, open, connecting, waiting, failure, openedAt } = props;
  // Read once when the row appears: "3 days ago" doesn't need a clock.
  const [now] = useState(() => Date.now());
  const ago = openedAt ? relativeTime(new Date(openedAt).toISOString(), now) : null;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li
          data-connection={connection.id}
          aria-busy={connecting}
          className={cn(
            "group relative flex items-center gap-1 overflow-hidden rounded-lg border pr-2 before:absolute before:inset-y-0 before:left-0 before:w-1",
            BAND[connection.color],
            (selected || connecting) && "ring-2 ring-ring",
          )}
        >
          <button
            type="button"
            aria-current={selected}
            onClick={props.onSelect}
            onDoubleClick={props.onConnect}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                props.onConnect();
              }
            }}
            className="flex min-w-0 flex-1 items-center gap-3 py-2 pr-2 pl-4 text-left outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring"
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
              {waiting ? (
                <span className="flex items-center gap-1.5 text-xs">
                  <Loader2Icon className="size-3 shrink-0 animate-spin text-muted-foreground" />
                  <span className="truncate">{waiting}</span>
                </span>
              ) : (
                <span className="block truncate text-xs text-muted-foreground">
                  {describeConnection(connection)}
                </span>
              )}
              {failure && !connecting && (
                <span
                  role="alert"
                  className="mt-0.5 block text-xs break-words text-danger first-letter:uppercase"
                >
                  {failure}
                </span>
              )}
            </span>
            {ago && !connecting && (
              <span className="shrink-0 text-xs text-muted-foreground" title="Last opened">
                {ago}
              </span>
            )}
          </button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Edit ${connection.name}`}
            onClick={props.onEdit}
            className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
          >
            <PencilIcon />
          </Button>
          {(selected || connecting) && (
            // It answers the press at once, and offers to stop when there is something to stop.
            <Button
              size="sm"
              variant={waiting ? "secondary" : "default"}
              onClick={waiting ? props.onCancel : props.onConnect}
              className={cn(connecting && !waiting && "bg-primary/70 hover:bg-primary/70")}
            >
              <BusyLabel busy={waiting !== null} working="Cancel">
                {failure && !connecting ? "Try again" : "Connect"}
              </BusyLabel>
            </Button>
          )}
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {connecting ? (
          <ContextMenuItem onSelect={props.onCancel}>
            <XIcon /> Cancel connecting
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onSelect={props.onConnect}>
            <PlugIcon /> Connect
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={props.onConnectInNewWindow}>
          <AppWindowIcon /> Open in new window
        </ContextMenuItem>
        <ContextMenuItem onSelect={props.onEdit}>
          <PencilIcon /> Edit…
        </ContextMenuItem>
        <ContextMenuItem onSelect={props.onDuplicate}>
          <CopyIcon /> Duplicate
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={props.onDelete}>
          <Trash2Icon /> Delete connection…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
