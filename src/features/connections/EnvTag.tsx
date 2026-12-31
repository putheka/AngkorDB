import type { ColorTag } from "@/bindings";
import { ColorDot } from "@/features/connections/ColorDot";
import { ENVIRONMENTS, environmentTag } from "@/features/connections/environment";
import { cn } from "@/lib/utils";

/** On a ground of its own, so it reads the same on a panel and on a tinted canvas. */
const TAG_STYLE: Record<ColorTag, string> = {
  none: "bg-muted text-muted-foreground",
  green: "bg-[color-mix(in_srgb,var(--success-solid)_15%,var(--background))] text-success",
  yellow: "bg-[color-mix(in_srgb,var(--warning-solid)_20%,var(--background))] text-warning",
  red: "bg-[color-mix(in_srgb,var(--danger-solid)_15%,var(--background))] text-danger ring-1 ring-danger-solid/50 ring-inset",
};

/** The group in capitals, coloured like the connection; a dot when it has no group. */
export function EnvTag({ connection }: { connection: { group: string | null; color: ColorTag } }) {
  const tag = environmentTag(connection);
  if (!tag) return <ColorDot color={connection.color} className="size-2" />;
  // The group may say something else ("WORK"): the tip says what the color means.
  const environment = ENVIRONMENTS.find((e) => e.value === tag.color && e.value !== "none");
  return (
    <span
      title={environment?.label}
      className={cn("shrink-0 rounded px-1.5 text-[10px] font-semibold", TAG_STYLE[tag.color])}
    >
      {tag.label}
    </span>
  );
}
