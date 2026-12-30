import { useMutation, useQuery } from "@tanstack/react-query";

import type { ConnectionConfig, PasswordChange } from "@/bindings";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";

export const connectionsKey = ["connections"] as const;

export function useConnections() {
  return useQuery({ queryKey: connectionsKey, queryFn: () => commands.listConnections() });
}

/** Written when a saved connection changes, for the other windows. */
const CHANGED_KEY = "angkordb.connectionsChanged";

/** Read the saved connections again, in every window. */
export function refreshConnections(): Promise<void> {
  try {
    // `localStorage` tells every window but this one. The value only has to be a new one.
    localStorage.setItem(CHANGED_KEY, crypto.randomUUID());
  } catch {
    // Without storage the other windows see the change when they are opened again.
  }
  return queryClient.invalidateQueries({ queryKey: connectionsKey });
}

/** Take in what another window changed, such as a connection that is read-only from now on. */
export function followConnectionsAcrossWindows(): void {
  window.addEventListener("storage", (event) => {
    if (event.key !== CHANGED_KEY) return;
    void queryClient.invalidateQueries({ queryKey: connectionsKey });
  });
}

export function useSaveConnection() {
  return useMutation({
    mutationFn: (input: {
      config: ConnectionConfig;
      password: PasswordChange;
      sshSecret: PasswordChange | null;
      sslKeySecret: PasswordChange | null;
      sshJumpSecret: PasswordChange | null;
    }) =>
      commands.saveConnection(
        input.config,
        input.password,
        input.sshSecret,
        input.sslKeySecret,
        input.sshJumpSecret,
      ),
    onSuccess: refreshConnections,
  });
}

export function useDeleteConnection() {
  return useMutation({
    mutationFn: (id: string) => commands.deleteConnection(id),
    onSuccess: refreshConnections,
  });
}

export function useDuplicateConnection() {
  return useMutation({
    mutationFn: (id: string) => commands.duplicateConnection(id),
    onSuccess: refreshConnections,
  });
}
