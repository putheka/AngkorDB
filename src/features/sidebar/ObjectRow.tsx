import { Fragment } from "react";

import type { DbObject } from "@/bindings";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { pillClass, rowClass } from "@/features/explorer/rowStyle";
import type { ObjectActionId, ObjectActionItem } from "@/features/objects/objectActions";
import { Highlighted } from "@/features/sidebar/Highlighted";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import type { TreeRow } from "@/features/sidebar/treeRows";
import { formatCompact, formatRowCount } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Marks a table that a file can be dropped on (`FileDropZone` looks for it). */
const importInto = ({ kind, schema, name }: DbObject) =>
  kind === "table" || kind === "partitionedTable"
    ? { "data-drop-schema": schema, "data-drop-table": name }
    : {};

interface ObjectRowProps {
  row: Extract<TreeRow, { type: "object" }>;
  /** Its tab is the one in front. */
  isActive: boolean;
  /** The keyboard cursor is here. */
  isCursor: boolean;
  /** Single click: a preview tab. */
  onOpen: () => void;
  /** Double click: a permanent tab, or whatever stands for one. */
  onPin: () => void;
  /** The right-click menu. */
  actions: ObjectActionItem[];
  onAction: (id: ObjectActionId) => void;
}

export function ObjectRow({
  row,
  isActive,
  isCursor,
  onOpen,
  onPin,
  actions,
  onAction,
}: ObjectRowProps) {
  const { object, indices } = row;
  const Icon = OBJECT_ICONS[object.kind];

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          {...importInto(object)}
          onMouseDown={(e) => {
            // Not the other buttons, nor ⌃-click: those are for the menu.
            if (e.button === 0 && !e.ctrlKey) onOpen();
          }}
          onDoubleClick={onPin}
          title={object.detail ? `${object.name}${object.detail}` : undefined}
          className={rowClass({ front: isActive, cursor: isCursor, className: "pl-[4.25rem]" })}
        >
          <Icon className={cn("size-3.5 shrink-0", OBJECT_COLORS[object.kind])} />
          <span className="min-w-0 truncate">
            <Highlighted text={object.name} indices={indices} />
            {object.detail && (
              <span className="ml-1 text-xs text-muted-foreground">{object.detail}</span>
            )}
          </span>
          {object.rowEstimate !== null && (
            <span className={pillClass} title={formatRowCount(object.rowEstimate, false)}>
              {formatCompact(object.rowEstimate)}
            </span>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {actions.map(({ id, label, below, destructive }, i) => (
          <Fragment key={id}>
            {below && !actions[i - 1]?.below && <ContextMenuSeparator />}
            <ContextMenuItem
              variant={destructive ? "destructive" : "default"}
              onSelect={() => onAction(id)}
            >
              {label}
            </ContextMenuItem>
          </Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
