import type { ColorTag } from "@/bindings";
import { ColorDot } from "@/features/connections/ColorDot";
import { ENVIRONMENTS } from "@/features/connections/environment";
import { cn } from "@/lib/utils";

const PICKED: Record<ColorTag, string> = {
  none: "border-ring bg-muted",
  green: "border-success-solid bg-success-solid/15",
  yellow: "border-warning-solid bg-warning-solid/15",
  red: "border-danger-solid bg-danger-solid/15",
};

/** How careful to be here, by name; each is shown in its color everywhere else. */
export function EnvironmentPicker({
  value,
  onChange,
}: {
  value: ColorTag;
  onChange: (color: ColorTag) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Environment" className="flex flex-wrap gap-1.5">
      {ENVIRONMENTS.map((environment) => (
        <button
          key={environment.value}
          type="button"
          role="radio"
          aria-checked={value === environment.value}
          onClick={() => onChange(environment.value)}
          className={cn(
            "flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
            value === environment.value
              ? PICKED[environment.value]
              : "text-muted-foreground hover:bg-muted",
          )}
        >
          <ColorDot color={environment.value} className="size-2" />
          {environment.label}
        </button>
      ))}
    </div>
  );
}
