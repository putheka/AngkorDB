import { Suspense } from "react";

import { SidebarResizer } from "@/components/layout/SidebarResizer";
import { SavedQueries } from "@/features/query/history/SavedQueries";
import { ObjectTree } from "@/features/sidebar/ObjectTree";
import { useConnections } from "@/features/connections/useConnections";
import { lazyNamed } from "@/lib/lazyNamed";
import { useBackupDialog } from "@/stores/backupDialog";
import { useGenerateDialog } from "@/stores/generateDialog";
import { useCompareDialog } from "@/stores/compareDialog";
import { useImportDialog } from "@/stores/importDialog";
import { useLayoutStore } from "@/stores/layout";
import { useSessionStore } from "@/stores/session";

const ImportHost = lazyNamed(() => import("@/features/import/ImportHost"), "ImportHost");
const GenerateHost = lazyNamed(() => import("@/features/generate/GenerateHost"), "GenerateHost");
const CompareHost = lazyNamed(() => import("@/features/compare/CompareHost"), "CompareHost");
const BackupDialog = lazyNamed(() => import("@/features/backup/BackupDialog"), "BackupDialog");

/** The open connection's databases, schemas and objects (the connection itself is in the toolbar). */
export function Sidebar() {
  const width = useLayoutStore((s) => s.sidebarWidth);
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const { data: connections = [] } = useConnections();
  const active = connections.find((c) => c.id === activeId);
  const importing = useImportDialog((s) => s.seed !== null);
  const generating = useGenerateDialog((s) => s.seed !== null);
  const comparing = useCompareDialog((s) => s.seed !== null);
  const backing = useBackupDialog((s) => s.open);

  return (
    <aside
      data-sidebar
      style={{ width }}
      className="relative flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      {activeId && <ObjectTree key={`tree:${activeId}`} connectionId={activeId} />}
      {/* Loaded when something asks for them (a menu item, ⌘K, a dropped file). */}
      <Suspense fallback={null}>
        {activeId && importing && <ImportHost connectionId={activeId} />}
        {activeId && generating && <GenerateHost connectionId={activeId} />}
        {activeId && comparing && <CompareHost connectionId={activeId} />}
        {activeId && backing && <BackupDialog connectionId={activeId} />}
      </Suspense>
      {activeId && (
        <SavedQueries
          key={`saved:${activeId}`}
          connectionId={activeId}
          connectionName={active?.name ?? ""}
        />
      )}

      <SidebarResizer />
    </aside>
  );
}
