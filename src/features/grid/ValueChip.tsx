import { chipTone, type ChipTone } from "@/features/grid/chips";
import { cn } from "@/lib/utils";

const TONES: Record<ChipTone, string> = {
  success: "border-success-solid/40 bg-success-solid/15 text-success",
  warning: "border-warning-solid/40 bg-warning-solid/15 text-warning",
  danger: "border-danger-solid/40 bg-danger-solid/15 text-danger",
  info: "border-info-solid/40 bg-info-solid/15 text-info",
  neutral: "border-border bg-muted/60 text-foreground",
};

/** A status as the grid draws it, for outside its canvas. */
export function ValueChip({ value }: { value: string }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-px text-xs",
        TONES[chipTone(value)],
      )}
    >
      <span aria-hidden className="size-1 shrink-0 rounded-full bg-current" />
      <span className="truncate">{value}</span>
    </span>
  );
}
