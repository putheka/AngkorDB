import { useQuery } from "@tanstack/react-query";
import { Loader2Icon, LockIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Elapsed } from "@/features/query/Elapsed";
import { useRunsFor } from "@/features/query/runs";
import { describeQueryWait } from "@/features/query/runWords";
import { commands } from "@/lib/ipc";
import { tabTitle, useTabsStore } from "@/stores/tabs";

/** Most queries are over by then. */
const SHOW_MS = 700;
const ASK_MS = 1500;

/**
 * Over the old result while a query takes its time (ANG-206): how long it runs, Stop, and when it
 * waits for a lock, who holds it.
 */
export function RunningNote({
  connectionId,
  tabId,
  startedAt,
  stopping,
  onStop,
}: {
  connectionId: string;
  tabId: string;
  startedAt: number | null;
  stopping: boolean;
  onStop: () => void;
}) {
  const shown = useRunsFor(startedAt, SHOW_MS);
  const slow = useRunsFor(startedAt, ASK_MS);
  const { data: wait = null } = useQuery({
    queryKey: ["queryWait", connectionId, tabId, startedAt],
    queryFn: () => commands.queryWait(connectionId, tabId),
    enabled: slow && !stopping,
    refetchInterval: 1500,
    // It is an extra: a role that may not ask just doesn't see it.
    retry: false,
    gcTime: 0,
  });
  const tabs = useTabsStore((s) => s.tabs);
  if (!shown || startedAt === null) return null;

  const holder = wait?.blockers[0];
  const own = tabs.find((tab) => tab.id === holder?.tabId);
  const titleOf = (id: string) => {
    const tab = tabs.find((t) => t.id === id);
    return tab && tabTitle(tab);
  };
  return (
    <div className="pointer-events-none absolute inset-x-0 top-14 z-10 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex max-w-xl flex-col gap-2 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg"
      >
        <div className="flex items-center gap-2">
          <Loader2Icon aria-hidden className="size-3.5 animate-spin text-muted-foreground" />
          <span>{stopping ? "Stopping…" : "Running"}</span>
          {/* Not read out: it changes five times a second. */}
          <span aria-hidden className="text-muted-foreground">
            <Elapsed since={startedAt} />
          </span>
          <Button size="xs" variant="outline" className="ml-3" onClick={onStop}>
            Stop
          </Button>
        </div>
        {wait && !stopping && (
          <div className="flex items-start gap-2 border-t pt-2">
            <LockIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <span className="min-w-0 flex-1 select-text">{describeQueryWait(wait, titleOf)}</span>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                const { activate, openActivity } = useTabsStore.getState();
                if (own) activate(own.id);
                else openActivity();
              }}
            >
              {own ? "Go to the tab" : "Open Activity"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
