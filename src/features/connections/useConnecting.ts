import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { ConnectionConfig } from "@/bindings";
import { waitingFor } from "@/features/connections/connecting";
import { commands } from "@/lib/ipc";
import { useSessionStore } from "@/stores/session";

/** A connection that opens faster than this shows no sign of waiting. */
const PATIENCE_MS = 300;

/**
 * The connection being opened and what it is waiting for, once that takes long enough to notice.
 */
export function useConnecting(connections: ConnectionConfig[]) {
  const connectingId = useSessionStore((s) => s.connectingId);
  const [lateId, setLateId] = useState<string | null>(null);
  useEffect(() => {
    if (connectingId === null) return;
    const timer = setTimeout(() => setLateId(connectingId), PATIENCE_MS);
    return () => {
      clearTimeout(timer);
      setLateId(null);
    };
  }, [connectingId]);

  const late = connectingId !== null && lateId === connectingId;
  const { data: stage } = useQuery({
    queryKey: ["connectStage", connectingId],
    queryFn: () => commands.connectStage(connectingId ?? ""),
    enabled: late,
    refetchInterval: 250,
    gcTime: 0,
    retry: false,
  });
  const connection = connections.find((c) => c.id === connectingId);
  if (!late || !connection) return null;
  return { id: connection.id, name: connection.name, words: waitingFor(connection, stage) };
}
