import type { ReactNode } from "react";

import { Splitter } from "@/components/Splitter";
import { useConnections } from "@/features/connections/useConnections";
import { Explorer } from "@/features/explorer/Explorer";
import { SavedQueries } from "@/features/query/history/SavedQueries";
import { PinnedTables } from "@/features/sidebar/PinnedTables";
import { cn } from "@/lib/utils";
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useLayoutStore } from "@/stores/layout";
import { useSessionStore } from "@/stores/session";

/** Of the window: beside the tabs, and floating over them. */
const MOST = 0.28;
const MOST_FLOATING = 0.85;

/** The panel's place and its edge. It alone follows the width: the tree isn't drawn again for it. */
function SidebarFrame({ peek, children }: { peek: boolean; children: ReactNode }) {
  const width = useLayoutStore((s) => s.sidebarWidth);
  const narrow = useLayoutStore((s) => s.narrow);
  const { setSidebarWidth, toggleSidebar } = useLayoutStore.getState();
  return (
    <div
      style={{ width }}
      className={cn(
        "relative flex min-h-0 shrink-0 has-[[data-hides]]:opacity-50",
        peek
          ? "max-w-[85vw] shadow-2xl"
          : narrow
            ? "absolute inset-y-0 left-2 z-30 max-w-[85vw] shadow-2xl"
            : "max-w-[28vw] has-[[data-dragged]]:max-w-none",
      )}
    >
      {children}
      <Splitter
        label="Resize the explorer"
        size={width}
        usual={SIDEBAR_DEFAULT}
        min={SIDEBAR_MIN}
        max={() =>
          Math.min(SIDEBAR_MAX, window.innerWidth * (narrow || peek ? MOST_FLOATING : MOST))
        }
        grows="right"
        onSize={setSidebarWidth}
        // It is hidden already, and goes by itself.
        {...(peek ? {} : { onHide: toggleSidebar })}
        className="absolute inset-y-0 -right-1 z-10"
      />
    </div>
  );
}

/**
 * The explorer panel: every connection and what is in it, then the tables and queries the person
 * keeps at hand. In a narrow window it floats over the tabs; `peek`: it does for a moment.
 */
export function Sidebar({ peek = false }: { peek?: boolean }) {
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const { data: connections = [] } = useConnections();
  const active = connections.find((c) => c.id === activeId);

  return (
    <SidebarFrame peek={peek}>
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
    </SidebarFrame>
  );
}
