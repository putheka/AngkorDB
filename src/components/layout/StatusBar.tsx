import { useQuery } from "@tanstack/react-query";

import { ConnectionStatus } from "@/components/layout/ConnectionMenu";
import { useConnections } from "@/features/connections/useConnections";
import { JobsButton } from "@/features/jobs/JobsButton";
import { commands } from "@/lib/ipc";
import { useSessionStore } from "@/stores/session";

/** The line along the bottom of the window: where you are, always in the same place. */
export function StatusBar() {
  const info = useQuery({ queryKey: ["app-info"], queryFn: () => commands.appInfo() });
  const { data: connections = [] } = useConnections();
  const open = useSessionStore((s) => s.openIds.length);
  const server = useSessionStore((s) => s.serverVersion);

  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 px-3.5 text-[11.5px] text-muted-foreground">
      <span className="shrink-0 tabular-nums">
        {open} of {connections.length} connected
      </span>
      <ConnectionStatus />
      <JobsButton />
      <span className="flex-1" />
      {server && (
        <span className="shrink-0 tabular-nums max-[40rem]:hidden">PostgreSQL {server}</span>
      )}
      {info.data && (
        <span className="shrink-0 tabular-nums max-[52rem]:hidden">
          AngkorDB {info.data.version}
        </span>
      )}
    </footer>
  );
}
