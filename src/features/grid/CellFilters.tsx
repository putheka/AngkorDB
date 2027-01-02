import type { FilterOp } from "@/bindings";
import {
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { typeKind } from "@/features/grid/columnHeader";
import { arityOf, cellConditions, describeCondition } from "@/features/grid/filters";
import { keyText } from "@/features/shortcuts/keys";

/** The cell menu's ways to filter by what the cell holds, "is this" first. */
export function CellFilters({
  column,
  value,
  onFilterBy,
}: {
  column: { name: string; typeName: string; typeOid: number };
  value: string | null;
  onFilterBy: (column: string, op: FilterOp, values: string[]) => void;
}) {
  const kind = typeKind(column.typeName, column.typeOid);
  const valuesFor = (op: FilterOp) => (value === null || arityOf(op) === 0 ? [] : [value]);
  const words = (op: FilterOp) => {
    const { words: said, value: shown } = describeCondition(
      { column: column.name, op, values: valuesFor(op) },
      kind,
    );
    return shown === "" ? said : `${said} ${shown}`;
  };
  const is: FilterOp = value === null ? "isNull" : "eq";
  return (
    <>
      <ContextMenuItem onSelect={() => onFilterBy(column.name, is, valuesFor(is))}>
        <span className="max-w-56 truncate">Filter: {words(is)}</span>
        <ContextMenuShortcut>{keyText("⌥-click")}</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuSub>
        <ContextMenuSubTrigger>Filter by</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {cellConditions(kind, value).map((op) => (
            <ContextMenuItem key={op} onSelect={() => onFilterBy(column.name, op, valuesFor(op))}>
              <span className="max-w-64 truncate">{words(op)}</span>
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  );
}
