import { TriangleAlertIcon } from "lucide-react";

import type { TableInfo } from "@/bindings";
import { Button } from "@/components/ui/button";
import { sizeParts, type HealthProblem, type SizePart } from "@/features/structure/health/health";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

const SHADES: Record<string, string> = {
  Table: "bg-primary",
  Indexes: "bg-primary/60",
};
const shade = (part: SizePart) => SHADES[part.name] ?? "bg-primary/30";

const percent = (share: number) => (share < 0.01 ? "under 1%" : `${Math.round(share * 100)}%`);

/** The size on disk as one bar. The words say the same as the bar, so it is hidden from readers. */
export function SizeBar({ info }: { info: TableInfo }) {
  const parts = sizeParts(info);
  if (parts.length === 0) return null;
  return (
    <div className="flex max-w-xl flex-col gap-1 text-xs">
      <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {parts.map((part) => (
          <span
            key={part.name}
            title={`${part.name}: ${percent(part.share)}`}
            className={cn("min-w-0.5", shade(part))}
            style={{ flexGrow: part.share, flexBasis: 0 }}
          />
        ))}
      </div>
      <ul aria-label="Size on disk" className="flex flex-wrap gap-x-4 gap-y-0.5">
        {parts.map((part) => (
          <li key={part.name} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 rounded-[2px]", shade(part))} />
            <span className="text-muted-foreground">{part.name}</span>
            <span className="tabular-nums">{formatBytes(part.bytes)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FIXES = { analyze: "Run ANALYZE", vacuum: "Open VACUUM", dropIndex: "Mark to drop" } as const;

/** One sentence for each problem, and one button that helps. */
export function HealthProblems({
  problems,
  busy,
  error,
  canFix,
  onFix,
}: {
  problems: HealthProblem[];
  /** The fix that is running. */
  busy: boolean;
  error: string | null;
  canFix: (fix: NonNullable<HealthProblem["fix"]>) => boolean;
  onFix: (fix: NonNullable<HealthProblem["fix"]>) => void;
}) {
  if (problems.length === 0 && error === null) return null;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <ul aria-label="Health" className="flex flex-col gap-0.5">
        {problems.map(({ id, text, fix }) => (
          <li key={id} className="flex min-h-6 flex-wrap items-center gap-x-2">
            <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0 text-warning" />
            <span className="select-text">{text}</span>
            {fix && canFix(fix) && (
              <Button
                size="xs"
                variant="outline"
                disabled={busy && fix.kind === "analyze"}
                onClick={() => onFix(fix)}
              >
                {busy && fix.kind === "analyze" ? "Running…" : FIXES[fix.kind]}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error !== null && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
