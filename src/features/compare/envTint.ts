import type { ColorTag } from "@/bindings";

/** The head of a side and the place around its rows, in the color of its environment. */
export const SIDE_HEAD: Record<ColorTag, string> = {
  none: "bg-muted/60",
  green: "bg-success-solid/15",
  yellow: "bg-warning-solid/20",
  red: "bg-danger-solid/20",
};
export const SIDE_BODY: Record<ColorTag, string> = {
  none: "",
  green: "bg-success-solid/[0.03]",
  yellow: "bg-warning-solid/[0.04]",
  red: "bg-danger-solid/[0.05]",
};
