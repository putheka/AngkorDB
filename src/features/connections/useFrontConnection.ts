import { useConnections } from "@/features/connections/useConnections";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useSessionStore } from "@/stores/session";

/** The connection in front and the database it is on, or `null` when none is open. */
export function useFrontConnection() {
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const { data: connections = [] } = useConnections();
  const database = useCurrentDatabase((s) => (activeId ? s.byConnection[activeId] : undefined));
  const connection = connections.find((c) => c.id === activeId);
  return connection ? { connection, database: database ?? connection.database } : null;
}
