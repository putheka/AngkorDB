import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { KeyRoundIcon, LinkIcon } from "lucide-react";
import { memo } from "react";

import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  inHandle,
  outHandle,
  type Card,
} from "@/features/diagram/layout";
import { OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { cn } from "@/lib/utils";

export type TableNode = Node<{ card: Card }, "table">;

/** Line ends are invisible: the line meets the card at a column row or at the header. */
const HANDLE = "!size-1 !min-h-0 !min-w-0 !border-0 !bg-transparent";

function Ends({ column, top }: { column: string | null; top: number }) {
  return (
    <>
      <Handle
        type="target"
        id={inHandle(column)}
        position={Position.Left}
        isConnectable={false}
        className={HANDLE}
        style={{ top }}
      />
      <Handle
        type="source"
        id={outHandle(column)}
        position={Position.Right}
        isConnectable={false}
        className={HANDLE}
        style={{ top }}
      />
    </>
  );
}

/** One table of the diagram: its name, then a row per column with its key marks and type. */
export const TableCard = memo(function TableCard({ data, selected }: NodeProps<TableNode>) {
  const { card } = data;
  const stub = card.kind === null;
  const Icon = card.kind ? OBJECT_ICONS[card.kind] : null;

  return (
    <div
      className={cn(
        "overflow-hidden rounded-md border bg-card text-card-foreground shadow-sm",
        stub && "border-dashed bg-muted/60 text-muted-foreground shadow-none",
        selected && "ring-2 ring-ring",
      )}
      style={{ width: card.width, height: card.height }}
      title={stub ? `${card.schema}.${card.name} (another schema)` : `${card.schema}.${card.name}`}
    >
      <div
        className="flex items-center gap-1.5 border-b bg-muted/50 px-2.5 text-xs font-semibold"
        style={{ height: HEADER_HEIGHT }}
      >
        {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className="truncate">{stub ? `${card.schema}.${card.name}` : card.name}</span>
        {card.kind && card.kind !== "table" && (
          <span className="ml-auto shrink-0 text-[10px] font-normal text-muted-foreground">
            {card.kind === "materializedView"
              ? "mat. view"
              : card.kind === "partitionedTable"
                ? "partitioned"
                : card.kind === "foreignTable"
                  ? "foreign"
                  : card.kind}
          </span>
        )}
      </div>
      <Ends column={null} top={HEADER_HEIGHT / 2} />

      {card.columns.length === 0 && (
        <div
          className="px-2.5 text-xs text-muted-foreground italic"
          style={{ lineHeight: `${ROW_HEIGHT}px` }}
        >
          No columns
        </div>
      )}
      {card.columns.map((c, i) => (
        <div
          key={c.name}
          className="flex items-center gap-1.5 px-2.5 font-mono text-[11px]"
          style={{ height: ROW_HEIGHT }}
        >
          <span className="flex w-3.5 shrink-0 justify-center">
            {c.primaryKey ? (
              <KeyRoundIcon className="size-3 text-amber-500" aria-label="Primary key" />
            ) : c.foreignKey ? (
              <LinkIcon className="size-3 text-sky-500" aria-label="Foreign key" />
            ) : null}
          </span>
          <span
            className={cn("min-w-0 truncate", c.primaryKey && "font-semibold")}
            title={c.nullable ? undefined : `${c.name} is NOT NULL`}
          >
            {c.name}
            {!c.nullable && !c.primaryKey && c.typeName && (
              <span className="text-muted-foreground" aria-label="not null">
                *
              </span>
            )}
          </span>
          <span className="ml-auto max-w-[50%] min-w-0 shrink-0 truncate pl-2 text-muted-foreground">
            {c.typeName}
          </span>
          <Ends column={c.name} top={HEADER_HEIGHT + i * ROW_HEIGHT + ROW_HEIGHT / 2} />
        </div>
      ))}
      {card.hidden > 0 && (
        <div
          className="px-2.5 text-[11px] text-muted-foreground"
          style={{ lineHeight: `${ROW_HEIGHT}px` }}
        >
          {card.hidden} more column{card.hidden === 1 ? "" : "s"}
        </div>
      )}
    </div>
  );
});
