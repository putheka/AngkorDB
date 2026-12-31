import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import type { TableStructure } from "@/bindings";
import { quoteIdent } from "@/features/grid/clipboard/formats";
import { runObjectOperation } from "@/features/objects/runObjectOperation";
import { openQueryWith } from "@/features/palette/openObject";
import { useWriteApproval } from "@/features/safety/approval";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { notify } from "@/lib/notify";

/**
 * What Postgres counted about a table, and the fixes that go with it. Only for what is stored in
 * one piece: a view has nothing, and the counters of a partitioned table are in its partitions.
 */
export function useTableHealth(
  connectionId: string,
  schema: string,
  table: string,
  structure: TableStructure | undefined,
) {
  const stored = structure?.kind === "table" || structure?.kind === "materializedView";
  const health = useQuery({
    // Under "schema": read again after a structure change, an ANALYZE and ⌘R.
    queryKey: ["schema", connectionId, "health", schema, table],
    queryFn: async () => ({
      ...(await commands.tableHealth(connectionId, schema, table)),
      readAt: Date.now(),
    }),
    enabled: stored,
    // It is only nice to know: no message when it can't be read.
    retry: false,
  });
  const { mode, name, approve } = useWriteApproval(connectionId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = `${quoteIdent(schema)}.${quoteIdent(table)}`;

  const analyze = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const approved = await approve({
        title: `Run ANALYZE on ${schema}.${table} on ${name}?`,
        lines: [`ANALYZE ${target};`],
        confirm: "Run ANALYZE",
        reason: `analyze ${table} on ${name}`,
      });
      if (!approved) return;
      await runObjectOperation(connectionId, { kind: "analyze", schema, name: table });
      notify(`Analyzed ${table}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    health: stored ? health.data : undefined,
    writable: mode !== "read-only",
    busy,
    error,
    analyze,
    openVacuum: () => openQueryWith(`VACUUM (ANALYZE, VERBOSE) ${target};\n`),
  };
}
