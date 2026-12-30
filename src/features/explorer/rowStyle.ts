import { cn } from "@/lib/utils";

/** What every line of the explorer shares. The front one is tinted, with a bar on its left edge. */
export const rowClass = ({
  front = false,
  cursor = false,
  className,
}: {
  front?: boolean;
  cursor?: boolean;
  className?: string;
}) =>
  cn(
    "group/row relative flex h-full cursor-default items-center gap-2 rounded-md pr-1.5 text-[13px] select-none",
    front
      ? "bg-sidebar-accent text-sidebar-accent-foreground before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full before:bg-primary"
      : "hover:bg-muted/70 active:bg-muted",
    cursor &&
      "group-focus-within/explorer:ring-2 group-focus-within/explorer:ring-ring group-focus-within/explorer:ring-inset",
    className,
  );

/** The count or size at the end of a line. */
export const pillClass =
  "ml-auto shrink-0 rounded-full border bg-muted/50 px-1.5 text-[10.5px] leading-4 text-muted-foreground tabular-nums";
