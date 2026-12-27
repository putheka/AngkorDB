import { useQueries, type QueryObserverResult } from "@tanstack/react-query";

import type { DbObject } from "@/bindings";
import { schemaKey, useSchemas } from "@/features/sidebar/useSchema";
import { commands } from "@/lib/ipc";

// A fixed function, so TanStack Query can reuse its result while nothing changed.
function combine(results: QueryObserverResult<DbObject[]>[]) {
  return {
    objects: results.flatMap((r) => r.data ?? []),
    pending: results.some((r) => r.isPending),
  };
}

/**
 * Every object of every (non-system) schema. Uses the same cache entries as the sidebar, so the
 * schema being browsed is already there and the others are read once, then kept for a while.
 */
export function useAllObjects(connectionId: string) {
  const schemas = useSchemas(connectionId);
  return useObjectsOf(
    connectionId,
    (schemas.data ?? []).map((s) => s.name),
  );
}

/** The objects of just these schemas; a schema that is not there (any more) has none. */
export function useSchemaObjects(connectionId: string, wanted: ReadonlySet<string>) {
  const schemas = useSchemas(connectionId);
  const found = useObjectsOf(
    connectionId,
    (schemas.data ?? []).map((s) => s.name).filter((name) => wanted.has(name)),
  );
  return { objects: found.objects, pending: schemas.isPending || found.pending };
}

function useObjectsOf(connectionId: string, schemas: string[]) {
  return useQueries({
    queries: schemas.map((schema) => ({
      queryKey: [...schemaKey(connectionId), "objects", schema],
      queryFn: () => commands.listObjects(connectionId, schema),
      staleTime: 30_000,
    })),
    combine,
  });
}
