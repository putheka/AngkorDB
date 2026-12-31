import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { HistoryFilter, SavedQueryInput } from "@/bindings";
import type { Drop } from "@/features/query/history/savedOrigin";
import { useFieldMemory } from "@/features/query/fields/memoryStore";
import { commands } from "@/lib/ipc";
import { useTabsStore } from "@/stores/tabs";

export const HISTORY_PAGE = 200;

export const historyKey = ["history"] as const;
export const savedKey = ["saved-queries"] as const;

/** The statements that match `search`, newest first; for one connection, or all of them. */
export function useHistory(search: string, connectionId: string | null, filter: HistoryFilter) {
  return useInfiniteQuery({
    queryKey: [...historyKey, connectionId, filter, search.trim()],
    queryFn: ({ pageParam }) =>
      commands.listHistory(search, connectionId, filter, HISTORY_PAGE, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.length < HISTORY_PAGE ? undefined : pages.length * HISTORY_PAGE,
    placeholderData: (previous) => previous,
  });
}

export function useDeleteHistoryEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => commands.deleteHistoryEntry(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: historyKey }),
  });
}

export function useClearHistory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string | null) => commands.clearHistory(connectionId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: historyKey }),
  });
}

/** Saved queries that can be used on this connection (its own, and those for every one). */
export function useSavedQueries(connectionId: string | null) {
  return useQuery({
    queryKey: [...savedKey, connectionId],
    queryFn: () => commands.listSavedQueries(connectionId),
  });
}

export function useSaveQuery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SavedQueryInput) => commands.saveQuery(input),
    onSuccess: (saved) => {
      useTabsStore.getState().renameSaved(saved.id, saved.name);
      return queryClient.invalidateQueries({ queryKey: savedKey });
    },
  });
}

export function useMoveSavedQuery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, folder, before }: Drop & { id: number }) =>
      commands.moveSavedQuery(id, folder, before),
    // Also when it failed: the list then shows what is there.
    onSettled: () => queryClient.invalidateQueries({ queryKey: savedKey }),
  });
}

export function useDeleteSavedQuery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => commands.deleteSavedQuery(id),
    onSuccess: (_, id) => {
      useFieldMemory.getState().forget(id);
      return queryClient.invalidateQueries({ queryKey: savedKey });
    },
  });
}
