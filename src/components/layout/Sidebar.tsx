import { SidebarResizer } from "@/components/layout/SidebarResizer";
import { useConnections } from "@/features/connections/useConnections";
import { Explorer } from "@/features/explorer/Explorer";
import { SavedQueries } from "@/features/query/history/SavedQueries";
import { PinnedTables } from "@/features/sidebar/PinnedTables";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { useSessionStore } from "@/stores/session";

/**
 * The explorer panel: every connection and what is in it, then the tables and queries the person
 * keeps at hand. In a narrow window it floats over the tabs.
 */
export function Sidebar() {
  const width = useLayoutStore((s) => s.sidebarWidth);
  const narrow = useLayoutStore((s) => s.narrow);
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const { data: connections = [] } = useConnections();
  const active = connections.find((c) => c.id === activeId);

  return (
    <div
      style={{ width: narrow ? width : `min(${width}px, 28vw)` }}
      className={cn(
        "relative flex min-h-0 max-w-[85vw] shrink-0",
        narrow && "absolute inset-y-0 left-2 z-30 shadow-2xl",
      )}
    >
      <aside
        aria-label="Explorer"
        data-area="sidebar"
        className="flex min-w-0 flex-1 flex-col panel text-sidebar-foreground"
      >
        <Explorer />
        {activeId && <PinnedTables key={`pins:${activeId}`} connectionId={activeId} />}
        {activeId && (
          <SavedQueries
            key={`saved:${activeId}`}
            connectionId={activeId}
            connectionName={active?.name ?? ""}
          />
        )}
      </aside>
      <SidebarResizer />
    </div>
  );
}
