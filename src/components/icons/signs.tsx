import type { SVGAttributes } from "react";

import { INDEX_PATH, KEY_PATH, LINK_PATH, TYPE_PATHS, UNIQUE_PATH } from "@/components/icons/paths";
import { typeKind } from "@/features/grid/columnHeader";
import { cn } from "@/lib/utils";

/** With a `label` it is read out; without one it only decorates the text beside it. */
function Sign({
  path,
  label,
  className,
  ...rest
}: { path: string; label?: string } & SVGAttributes<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-3.5 shrink-0", className)}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      {...rest}
    >
      {label && <title>{label}</title>}
      <path d={path} />
    </svg>
  );
}

/** What kind of value a column holds: the sign its header in the grid has. */
export function TypeIcon({
  typeName,
  typeOid,
  className,
}: {
  typeName: string;
  typeOid?: number;
  className?: string;
}) {
  const kind = typeKind(typeName, typeOid);
  // Without its id, a type that isn't one of the usual ones is mostly an enum or a domain.
  const shown = kind === "other" && typeOid === undefined ? "custom" : kind;
  return <Sign path={TYPE_PATHS[shown]} className={cn("text-muted-foreground", className)} />;
}

/** Gold, as in the grid: the primary key. */
export function KeySign({ className }: { className?: string }) {
  return (
    <Sign path={KEY_PATH} label="Primary key" className={cn("text-warning-solid", className)} />
  );
}

export function LinkSign({
  label = "Foreign key",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return <Sign path={LINK_PATH} label={label} className={cn("text-info-solid", className)} />;
}

/** Beside an index's name, whose badges say the same in words. */
export function IndexSign({ primary, unique }: { primary: boolean; unique: boolean }) {
  if (primary) return <Sign path={KEY_PATH} className="text-warning-solid" />;
  return <Sign path={unique ? UNIQUE_PATH : INDEX_PATH} className="text-muted-foreground" />;
}
