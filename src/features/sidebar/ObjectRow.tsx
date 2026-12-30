import type { ObjectKind } from "@/bindings";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { pillClass, rowClass } from "@/features/explorer/rowStyle";
import { showInDiagram } from "@/features/diagram/focus";
import { useCompareDialog } from "@/stores/compareDialog";
import { Highlighted } from "@/features/sidebar/Highlighted";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { useSessionStore } from "@/stores/session";
import { isPinned, togglePin } from "@/features/sidebar/pinList";
import { usePins } from "@/features/sidebar/pins";
import { isOpenable, type TreeRow } from "@/features/sidebar/treeRows";
import { copyAndNotify } from "@/lib/notify";
import { formatCompact, formatRowCount } from "@/lib/format";
import { qualifiedName } from "@/lib/sql";
import { cn } from "@/lib/utils";

interface ObjectRowProps {
  row: Extract<TreeRow, { type: "object" }>;
  /** Its tab is the one in front. */
  isActive: boolean;
  /** The connection allows writes: without, the actions that write are left out. */
  writable: boolean;
  /** The keyboard cursor is here. */
  isCursor: boolean;
  /** Single click: a preview tab. */
  onOpen: () => void;
  /** Double click or the menu: a permanent tab. */
  onPin: () => void;
  /** Open it on its Structure view. */
  onStructure: () => void;
  /** Rename, truncate, drop or refresh it (the menu). */
  onAction: (
    action: "rename" | "truncate" | "drop" | "refresh" | "export" | "import" | "generate",
  ) => void;
  /** Open the SQL that defines it in a query tab (functions, views, …). */
  onDefinition: () => void;
  /** The dialog of a sequence or an enum type. */
  onDetails: () => void;
}

const TABLES: ObjectKind[] = ["table", "partitionedTable"];
/** What can be written to a file: anything with rows. */
const EXPORTABLE: ObjectKind[] = [
  "table",
  "partitionedTable",
  "foreignTable",
  "view",
  "materializedView",
];
const DEFINED: ObjectKind[] = ["function", "procedure", "view", "materializedView"];
const RENAMEABLE: ObjectKind[] = [...TABLES, "foreignTable", "view", "materializedView"];

export function ObjectRow({
  row,
  isActive,
  writable,
  isCursor,
  onOpen,
  onPin,
  onStructure,
  onAction,
  onDefinition,
  onDetails,
}: ObjectRowProps) {
  const { object, indices } = row;
  const Icon = OBJECT_ICONS[object.kind];
  const openable = isOpenable(object.kind);
  const { pins, setPins } = usePins(useSessionStore((s) => s.activeConnectionId) ?? "");

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          onMouseDown={(e) => {
            // Not the other buttons, nor ⌃-click: those are for the menu.
            if (e.button === 0 && !e.ctrlKey) onOpen();
          }}
          onDoubleClick={() => {
            if (object.kind === "function" || object.kind === "procedure") onDefinition();
            else if (object.kind === "sequence" || object.kind === "enumType") onDetails();
            else onPin();
          }}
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
        {openable && <ContextMenuItem onSelect={onPin}>Open in new tab</ContextMenuItem>}
        {openable && (
          <ContextMenuItem
            onSelect={() =>
              setPins(
                togglePin(pins, { schema: object.schema, name: object.name, kind: object.kind }),
              )
            }
          >
            {isPinned(pins, object) ? "Unpin from sidebar" : "Pin to sidebar"}
          </ContextMenuItem>
        )}
        {openable && <ContextMenuItem onSelect={onStructure}>Open structure</ContextMenuItem>}
        {openable && (
          <ContextMenuItem onSelect={() => showInDiagram(object.schema, object.name)}>
            Show in diagram
          </ContextMenuItem>
        )}
        {(object.kind === "table" || object.kind === "partitionedTable") && (
          <ContextMenuItem
            onSelect={() =>
              useCompareDialog.getState().open({ schema: object.schema, table: object.name })
            }
          >
            Compare data…
          </ContextMenuItem>
        )}
        {DEFINED.includes(object.kind) && (
          <ContextMenuItem onSelect={onDefinition}>
            {object.kind === "function" || object.kind === "procedure"
              ? "Open source in a query tab"
              : "Edit definition in a query tab"}
          </ContextMenuItem>
        )}
        {writable && object.kind === "materializedView" && (
          <ContextMenuItem onSelect={() => onAction("refresh")}>Refresh…</ContextMenuItem>
        )}
        {object.kind === "sequence" && (
          <ContextMenuItem onSelect={onDetails}>Sequence…</ContextMenuItem>
        )}
        {object.kind === "enumType" && (
          <ContextMenuItem onSelect={onDetails}>Values…</ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => copyAndNotify(object.name, object.name)}>
          Copy name
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => {
            const name = qualifiedName(object.schema, object.name);
            copyAndNotify(name, name);
          }}
        >
          Copy as schema.name
        </ContextMenuItem>
        {(writable || EXPORTABLE.includes(object.kind)) && <ContextMenuSeparator />}
        {EXPORTABLE.includes(object.kind) && (
          <ContextMenuItem onSelect={() => onAction("export")}>Export…</ContextMenuItem>
        )}
        {writable && TABLES.includes(object.kind) && (
          <ContextMenuItem onSelect={() => onAction("import")}>Import…</ContextMenuItem>
        )}
        {writable && TABLES.includes(object.kind) && (
          <ContextMenuItem onSelect={() => onAction("generate")}>Generate rows…</ContextMenuItem>
        )}
        {writable && RENAMEABLE.includes(object.kind) && (
          <ContextMenuItem onSelect={() => onAction("rename")}>Rename…</ContextMenuItem>
        )}
        {writable && TABLES.includes(object.kind) && (
          <ContextMenuItem onSelect={() => onAction("truncate")}>Truncate…</ContextMenuItem>
        )}
        {writable && RENAMEABLE.includes(object.kind) && (
          <ContextMenuItem variant="destructive" onSelect={() => onAction("drop")}>
            Drop…
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
