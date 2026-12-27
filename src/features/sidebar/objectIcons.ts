import {
  EyeIcon,
  HashIcon,
  LayersIcon,
  ListIcon,
  SquareFunctionIcon,
  Table2Icon,
  type LucideIcon,
} from "lucide-react";

import type { ObjectKind } from "@/bindings";

/** One icon per kind of database object, for the sidebar and the tabs. */
export const OBJECT_ICONS: Record<ObjectKind, LucideIcon> = {
  table: Table2Icon,
  partitionedTable: Table2Icon,
  foreignTable: Table2Icon,
  view: EyeIcon,
  materializedView: LayersIcon,
  function: SquareFunctionIcon,
  procedure: SquareFunctionIcon,
  sequence: HashIcon,
  enumType: ListIcon,
};

/** And one color, the same in the explorer, the tabs and the command field. */
export const OBJECT_COLORS: Record<ObjectKind, string> = {
  table: "text-kind-table",
  partitionedTable: "text-kind-table",
  foreignTable: "text-kind-table",
  view: "text-kind-view",
  materializedView: "text-kind-view",
  function: "text-kind-function",
  procedure: "text-kind-function",
  sequence: "text-kind-sequence",
  enumType: "text-kind-type",
};
