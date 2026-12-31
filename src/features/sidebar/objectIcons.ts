import { createLucideIcon, type LucideIcon } from "lucide-react";

import type { ObjectKind } from "@/bindings";
import { OBJECT_PATHS } from "@/components/icons/paths";

const icon = (kind: ObjectKind): LucideIcon =>
  createLucideIcon({
    name: `object-${kind}`,
    size: 24,
    node: [["path", { d: OBJECT_PATHS[kind], key: kind }]],
  });

/** One icon per kind of database object: explorer, tabs, command field and diagram. */
export const OBJECT_ICONS: Record<ObjectKind, LucideIcon> = {
  table: icon("table"),
  partitionedTable: icon("partitionedTable"),
  foreignTable: icon("foreignTable"),
  view: icon("view"),
  materializedView: icon("materializedView"),
  function: icon("function"),
  procedure: icon("procedure"),
  sequence: icon("sequence"),
  enumType: icon("enumType"),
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
