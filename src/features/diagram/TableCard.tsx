import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { KeyRoundIcon, LinkIcon, PencilIcon, PlusIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { memo, useState } from "react";

import { ColumnPopover } from "@/features/diagram/edit/ColumnPopover";
import { blankColumnForm } from "@/features/diagram/edit/editSupport";
import { columnKey } from "@/features/diagram/edit/diagramEdits";
import { useDiagramEditContext } from "@/features/diagram/edit/useDiagramEdit";
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  inHandle,
  outHandle,
  type Card,
  type CardColumn,
} from "@/features/diagram/layout";
import { OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { cn } from "@/lib/utils";

/** `editable`: edit mode is on and the card is a table, so it shows its change buttons. */
export type TableNode = Node<{ card: Card; editable: boolean }, "table">;

/** The room under the columns for "Add column" when a card is editable. */
export const EDIT_ROW = ROW_HEIGHT;

/** Line ends are invisible: the line meets the card at a column row or at the header. */
const HANDLE = "!size-1 !min-h-0 !min-w-0 !border-0 !bg-transparent";
/** In edit mode the end of a column's line is a dot a key can be dragged from and to. */
const HANDLE_EDIT =
  "!size-2.5 !min-h-0 !min-w-0 !rounded-full !border !border-border !bg-background hover:!border-primary hover:!bg-primary";

/**
 * Where lines meet the card. They sit on the card (not inside a row) so `top` is measured from
 * the card. With `connectable` a key can be dragged from the left dot of the column that has it
 * to the right dot of the column it points at.
 */
function Ends({
  column,
  top,
  connectable = false,
}: {
  column: string | null;
  top: number;
  connectable?: boolean;
}) {
  const className = connectable && column !== null ? HANDLE_EDIT : HANDLE;
  return (
    <>
      <Handle
        type="target"
        id={inHandle(column)}
        position={Position.Left}
        isConnectable={connectable}
        className={className}
        style={{ top }}
      />
      <Handle
        type="source"
        id={outHandle(column)}
        position={Position.Right}
        isConnectable={connectable}
        className={className}
        style={{ top }}
      />
    </>
  );
}

const ACTION =
  "nodrag nopan inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-accent-foreground";
/** The buttons of a column row show on hover. They are hidden by opacity, not removed, so a form opened from one stays anchored to it. */
const ROW_ACTION =
  "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100";

/** The name of a table being typed: Enter keeps it, Escape or leaving the box with nothing typed doesn't. */
function NameInput({
  name,
  onDone,
  onCancel,
}: {
  name: string;
  onDone: (name: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(name);
  return (
    <input
      aria-label="Table name"
      autoFocus
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onDone(text);
        else if (e.key === "Escape") onCancel();
      }}
      onBlur={() => onDone(text)}
      className="nodrag nopan min-w-0 flex-1 rounded border bg-background px-1 py-0.5 text-xs font-semibold outline-none focus:ring-2 focus:ring-ring/50"
    />
  );
}

function Row({
  table,
  column,
  editable,
}: {
  table: string;
  column: CardColumn;
  editable: boolean;
}) {
  const edit = useDiagramEditContext();
  const c = column;
  const mark = edit?.marks.columns[columnKey(table, c.name)];
  const dropped = mark?.state === "dropped";
  const fresh = mark?.state === "new";
  const changed = mark?.state === "changed";
  const was = [
    mark?.renamedFrom ? `was ${mark.renamedFrom}` : null,
    mark?.typeFrom ? `was ${mark.typeFrom}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div
      className={cn(
        "group relative flex items-center gap-1.5 px-2.5 font-mono text-[11px]",
        fresh && "border-l-2 border-emerald-500 bg-emerald-500/10 pl-2",
        dropped && "bg-destructive/10 text-muted-foreground line-through",
      )}
      style={{ height: ROW_HEIGHT }}
      title={dropped ? `${c.name} will be dropped` : fresh ? `${c.name} is new` : undefined}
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
      {changed && (
        <span
          className="size-1.5 shrink-0 rounded-full bg-amber-500"
          role="img"
          aria-label="changed"
          title={was || "changed"}
        />
      )}
      <span className="ml-auto max-w-[50%] min-w-0 shrink-0 truncate pl-2 text-muted-foreground">
        {c.typeName}
      </span>
      {editable && edit && (
        <span className="absolute inset-y-0 right-1 flex items-center gap-0.5 pl-1 group-focus-within:bg-card group-hover:bg-card">
          {dropped ? (
            <button
              type="button"
              className={cn(ACTION, ROW_ACTION)}
              aria-label={`Keep column ${c.name}`}
              title="Keep this column"
              onClick={() => edit.restore(table, c.name)}
            >
              <Undo2Icon className="size-3" />
            </button>
          ) : (
            <>
              <ColumnPopover
                title={`Change ${c.name}`}
                isNew={false}
                initial={{
                  ...blankColumnForm(c.name),
                  typeName: c.typeName,
                  nullable: c.nullable,
                }}
                onSubmit={(form) => edit.editColumn(table, c.name, form)}
              >
                <button
                  type="button"
                  className={cn(ACTION, ROW_ACTION)}
                  aria-label={`Change column ${c.name}`}
                  title="Rename, change the type or NOT NULL"
                >
                  <PencilIcon className="size-3" />
                </button>
              </ColumnPopover>
              <button
                type="button"
                className={cn(ACTION, ROW_ACTION)}
                aria-label={`Drop column ${c.name}`}
                title="Drop this column"
                onClick={() => edit.dropColumn(table, c.name)}
              >
                <Trash2Icon className="size-3" />
              </button>
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** One table of the diagram: its name, then a row per column with its key marks and type. */
export const TableCard = memo(function TableCard({ data, selected }: NodeProps<TableNode>) {
  const { card, editable } = data;
  const edit = useDiagramEditContext();
  const stub = card.kind === null;
  const Icon = card.kind ? OBJECT_ICONS[card.kind] : null;
  const mark = stub ? undefined : edit?.marks.tables[card.name];
  const fresh = mark?.state === "new";
  const dropped = mark?.state === "dropped";
  const changed = mark?.state === "changed";
  const renaming = editable && edit?.renaming === card.name;
  const height = card.height + (editable ? EDIT_ROW : 0);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-md border bg-card text-card-foreground shadow-sm",
        stub && "border-dashed bg-muted/60 text-muted-foreground shadow-none",
        fresh && "border-emerald-500",
        dropped && "border-dashed border-destructive opacity-70",
        selected && "ring-2 ring-ring",
      )}
      style={{ width: card.width, height }}
      title={stub ? `${card.schema}.${card.name} (another schema)` : `${card.schema}.${card.name}`}
    >
      <div
        className="group flex items-center gap-1.5 border-b bg-muted/50 px-2.5 text-xs font-semibold"
        style={{ height: HEADER_HEIGHT }}
      >
        {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
        {renaming && edit ? (
          <NameInput
            name={card.name}
            onDone={(name) => edit.renameTable(card.name, name)}
            onCancel={edit.stopRename}
          />
        ) : (
          <span
            className={cn("truncate", dropped && "line-through")}
            onDoubleClick={
              editable && edit && !dropped
                ? (e) => {
                    e.stopPropagation();
                    edit.startRename(card.name);
                  }
                : undefined
            }
          >
            {stub ? `${card.schema}.${card.name}` : card.name}
          </span>
        )}
        {fresh && (
          <span className="shrink-0 rounded bg-emerald-500/15 px-1 text-[10px] font-normal text-emerald-700 dark:text-emerald-300">
            new
          </span>
        )}
        {mark?.renamedFrom && (
          <span
            className="shrink-0 text-[10px] font-normal text-muted-foreground"
            title={`was ${mark.renamedFrom}`}
          >
            was {mark.renamedFrom}
          </span>
        )}
        {changed && (
          <span
            className="size-1.5 shrink-0 rounded-full bg-amber-500"
            role="img"
            aria-label="changed"
            title="Has pending changes"
          />
        )}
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
        {editable && edit && !renaming && (
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            {dropped ? (
              <button
                type="button"
                className={ACTION}
                aria-label={`Keep table ${card.name}`}
                title="Keep this table"
                onClick={() => edit.restore(card.name, null)}
              >
                <Undo2Icon className="size-3" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={ACTION}
                  aria-label={`Rename table ${card.name}`}
                  title="Rename this table"
                  onClick={() => edit.startRename(card.name)}
                >
                  <PencilIcon className="size-3" />
                </button>
                <button
                  type="button"
                  className={ACTION}
                  aria-label={`Drop table ${card.name}`}
                  title="Drop this table"
                  onClick={() => edit.dropTable(card.name)}
                >
                  <Trash2Icon className="size-3" />
                </button>
              </>
            )}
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
      {card.columns.map((c) => (
        <Row key={c.name} table={card.name} column={c} editable={editable && !dropped} />
      ))}
      {card.columns.map((c, i) => (
        <Ends
          key={c.name}
          column={c.name}
          top={HEADER_HEIGHT + i * ROW_HEIGHT + ROW_HEIGHT / 2}
          connectable={edit?.on === true && !dropped && mark?.state !== "dropped" && !stub}
        />
      ))}
      {card.hidden > 0 && (
        <div
          className="px-2.5 text-[11px] text-muted-foreground"
          style={{ lineHeight: `${ROW_HEIGHT}px` }}
        >
          {card.hidden} more column{card.hidden === 1 ? "" : "s"}
        </div>
      )}
      {editable && edit && !dropped && (
        <ColumnPopover
          title={`Add a column to ${card.name}`}
          isNew
          initial={blankColumnForm()}
          onSubmit={(form) => edit.addColumn(card.name, form)}
        >
          <button
            type="button"
            className="nodrag nopan flex w-full items-center gap-1.5 px-2.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            style={{ height: EDIT_ROW }}
          >
            <PlusIcon className="size-3" />
            Add column
          </button>
        </ColumnPopover>
      )}
    </div>
  );
});
