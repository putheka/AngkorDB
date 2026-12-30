import type { ColorTag } from "@/bindings";
import { ColorDot } from "@/features/connections/ColorDot";
import { environmentTag } from "@/features/connections/environment";
import { cn } from "@/lib/utils";

const TAG_STYLE: Record<ColorTag, string> = {
  none: "bg-muted text-muted-foreground",
  green: "bg-success-solid/15 text-success",
  yellow: "bg-warning-solid/20 text-warning",
  red: "bg-danger-solid/15 text-danger ring-1 ring-danger-solid/50 ring-inset",
};

/** The group in capitals, coloured like the connection; a dot when it has no group. */
export function EnvTag({ connection }: { connection: { group: string | null; color: ColorTag } }) {
  const tag = environmentTag(connection);
  if (!tag) return <ColorDot color={connection.color} className="size-2" />;
  return (
    <span className={cn("shrink-0 rounded px-1.5 text-[10px] font-semibold", TAG_STYLE[tag.color])}>
      {tag.label}
    </span>
  );
}
