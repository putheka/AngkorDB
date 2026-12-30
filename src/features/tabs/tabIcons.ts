import {
  ActivityIcon,
  GitCompareIcon,
  NetworkIcon,
  NotebookTextIcon,
  SearchIcon,
  ShieldIcon,
  SquareTerminalIcon,
  type LucideIcon,
} from "lucide-react";

import type { Tab } from "@/stores/tabs";

/** The icon of each kind of tab; a table's comes from what kind of table it is. */
export const TAB_ICONS: Record<Exclude<Tab["kind"], "table">, LucideIcon> = {
  activity: ActivityIcon,
  roles: ShieldIcon,
  diagram: NetworkIcon,
  search: SearchIcon,
  compare: GitCompareIcon,
  notebook: NotebookTextIcon,
  query: SquareTerminalIcon,
};
