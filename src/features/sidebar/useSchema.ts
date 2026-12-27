import { useMutation, useQuery } from "@tanstack/react-query";

import type { SchemaInfo } from "@/bindings";
import { guardUnsaved } from "@/features/grid/editing/unsavedGuard";
import { dataKey } from "@/features/grid/useTableData";
import { useDatabaseRecents } from "@/features/palette/databaseRecents";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";
import { useBrowserStore } from "@/stores/browser";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useTabsStore } from "@/stores/tabs";

/** Prefix of every cached schema query of one connection. */
export const schemaKey = (connectionId: string) => ["schema", connectionId] as const;

// `null` (no connection in front) asks for nothing.
export function useDatabases(connectionId: string | null) {
  return useQuery({
    queryKey: [...schemaKey(connectionId ?? ""), "databases"],
    queryFn: () => commands.listDatabases(connectionId ?? ""),
    enabled: connectionId !== null,
  });
}

export function useSchemas(connectionId: string | null) {
  return useQuery({
    queryKey: [...schemaKey(connectionId ?? ""), "schemas"],
    queryFn: () => commands.listSchemas(connectionId ?? "", false),
    enabled: connectionId !== null,
  });
}

const NO_SCHEMAS: SchemaInfo[] = [];

export function useObjects(connectionId: string | null, schema: string | null) {
  return useQuery({
    queryKey: [...schemaKey(connectionId ?? ""), "objects", schema],
    queryFn: () => commands.listObjects(connectionId ?? "", schema ?? "public"),
    enabled: connectionId !== null && schema !== null,
  });
}

/** The schema being browsed: the user's pick if it still exists, else the first (`public`). */
export function useCurrentSchema(connectionId: string | null) {
  const schemas = useSchemas(connectionId);
  const picked = useBrowserStore((s) => s.schema);
  const setSchema = useBrowserStore((s) => s.setSchema);
  const list = schemas.data ?? NO_SCHEMAS;
  const schema = list.find((s) => s.name === picked)?.name ?? list[0]?.name ?? null;
  return { schema, schemas: list, setSchema, query: schemas };
}

/** Re-read databases, schemas and objects (the refresh button and ⌘R). */
export function refreshSchema(connectionId: string) {
  return queryClient.invalidateQueries({ queryKey: schemaKey(connectionId) });
}

/** The session behind the connection now points at another database: nothing cached is valid. */
export function useSwitchDatabase(connectionId: string) {
  return useMutation({
    mutationFn: async (database: string) => {
      // The tabs close with the old database, and their staged edits with them: ask first.
      if (!(await guardUnsaved(connectionId, "switch database"))) return false;
      await commands.switchDatabase(connectionId, database);
      return true;
    },
    onSuccess: async (switched, database) => {
      if (!switched) return;
      useDatabaseRecents.getState().add(connectionId, database);
      useCurrentDatabase.getState().set(connectionId, database);
      useTabsStore.getState().closeAll();
      useBrowserStore.getState().setSchema(null);
      await queryClient.resetQueries({ queryKey: schemaKey(connectionId) });
      queryClient.removeQueries({ queryKey: dataKey(connectionId) });
    },
  });
}
