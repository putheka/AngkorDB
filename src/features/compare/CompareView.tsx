import { ArrowRightIcon, TriangleAlertIcon } from "lucide-react";

import type { CompareSpec } from "@/features/compare/compareSetup";
import { useConnections } from "@/features/connections/useConnections";
import { useSessionStore } from "@/stores/session";

/**
 * The Compare tab (ANG-113): what is being compared, how the rows are matched and which
 * columns. The comparison itself comes with the next steps.
 */
export function CompareView({ connectionId, spec }: { connectionId: string; spec: CompareSpec }) {
  const connections = useConnections().data ?? [];
  const openIds = useSessionStore((s) => s.openIds);
  const sourceName = connections.find((c) => c.id === connectionId)?.name ?? connectionId;
  const targetName =
    connections.find((c) => c.id === spec.target.connectionId)?.name ?? spec.target.connectionName;
  const targetOpen = openIds.includes(spec.target.connectionId);

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <Side
          name={sourceName}
          schema={spec.source.schema}
          table={spec.source.table}
          label="Source"
        />
        <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
        <Side
          name={targetName}
          schema={spec.target.schema}
          table={spec.target.table}
          label="Target"
        />
      </div>

      {!targetOpen && (
        <p
          role="alert"
          className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300"
        >
          <TriangleAlertIcon className="size-3.5" />
          {targetName} is not open: open it to run this comparison.
        </p>
      )}

      <dl className="grid max-w-2xl grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-xs">
        <dt className="text-muted-foreground">Matched by</dt>
        <dd className="font-mono">{spec.key.join(", ")}</dd>
        <dt className="text-muted-foreground">Compared columns</dt>
        <dd className="font-mono break-words">
          {spec.columns.length > 0 ? spec.columns.join(", ") : "none: only present or missing"}
        </dd>
        <dt className="text-muted-foreground">Rows where</dt>
        <dd className="font-mono break-words">{spec.where === "" ? "all rows" : spec.where}</dd>
      </dl>

      <p className="text-xs text-muted-foreground">
        The comparison runs from this tab in the next step of data compare.
      </p>
    </div>
  );
}

function Side({
  name,
  schema,
  table,
  label,
}: {
  name: string;
  schema: string;
  table: string;
  label: string;
}) {
  return (
    <div className="rounded-md border px-3 py-2">
      <div className="text-[11px] text-muted-foreground uppercase">{label}</div>
      <div className="font-mono">
        {schema}.{table}
      </div>
      <div className="text-xs text-muted-foreground">{name}</div>
    </div>
  );
}
