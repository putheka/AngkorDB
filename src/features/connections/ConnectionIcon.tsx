import { DatabaseIcon } from "lucide-react";

import type { ColorTag } from "@/bindings";
import { cn } from "@/lib/utils";

/** The icon's color follows the connection's color tag (green for local, red for production…). */
const TINT: Record<ColorTag, string> = {
  none: "bg-muted text-muted-foreground",
  green: "bg-success-solid/15 text-success-solid",
  yellow: "bg-warning-solid/15 text-warning-solid",
  red: "bg-danger-solid/15 text-danger-solid",
};

/** A connection at a glance: a tile in its color, with a green dot while it is open. */
export function ConnectionIcon({
  color,
  open = false,
  className,
}: {
  color: ColorTag;
  open?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative flex size-6 shrink-0 items-center justify-center rounded-md",
        TINT[color],
        className,
      )}
    >
      <DatabaseIcon className="size-4" fill="currentColor" fillOpacity={0.22} />
      {open && (
        <span
          role="img"
          aria-label="Connected"
          className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-success-solid ring-2 ring-background"
        />
      )}
    </span>
  );
}
