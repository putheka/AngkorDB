import { lazy, Suspense, useEffect, useState } from "react";

import { TabBar } from "@/components/layout/TabBar";
import { ConnectionHosts } from "@/components/layout/ConnectionHosts";
import { RightSlotContext } from "@/components/layout/rightSlotContext";
import { SidebarPeek } from "@/components/layout/SidebarPeek";
import { StatusBar } from "@/components/layout/StatusBar";
import { TabToolbar } from "@/components/layout/TabToolbar";
import { TitleBar } from "@/components/layout/TitleBar";
import { useHalves } from "@/features/tabs/halvesStore";
import { useTabShortcuts } from "@/features/tabs/useTabShortcuts";
import { QuitConfirmDialog } from "@/features/settings/quitConfirm";
import { Toasts } from "@/components/Toasts";
import { UpdateBanner } from "@/features/updates/UpdateBanner";
import { useLaunchUpdateCheck } from "@/features/updates/useLaunchUpdateCheck";
import { commands } from "@/lib/ipc";
import { useEnvironmentColor } from "@/lib/useEnvironmentColor";
import { useAppearance } from "@/stores/appearance";
import { useBackupDialog } from "@/stores/backupDialog";
import { useBrowserStore } from "@/stores/browser";
import { useImportDialog } from "@/stores/importDialog";
import { useTabsStore } from "@/stores/tabs";
import { useUpdates } from "@/stores/updates";
import { useWelcome } from "@/stores/welcome";
import { useFocusAreas } from "@/features/focus/useFocusAreas";
import { useNativeMenu } from "@/features/shortcuts/nativeMenu";
import { FileDropZone } from "@/features/import/FileDropZone";
import { useDockOpen } from "@/features/workspace/useDockOpen";
import { ShortcutHints } from "@/features/shortcuts/ShortcutHints";
import { runFirst, useShortcut, useShortcutDispatcher } from "@/features/shortcuts/registry";
import { stepZoom } from "@/features/appearance/prefs";
import { useWorkspacePersistence } from "@/features/workspace/useWorkspacePersistence";
import { refreshData } from "@/features/grid/useTableData";
import { refreshSchema } from "@/features/sidebar/useSchema";
import { useLink } from "@/features/connections/link/linkStore";
import { OfflineBar } from "@/features/connections/link/OfflineBar";
import { useWatchLink } from "@/features/connections/link/useWatchLink";
import { ConnectionDialogs } from "@/features/connections/ConnectionDialogs";
import { WelcomeScreen } from "@/features/connections/WelcomeScreen";
import { ClosingSheet } from "@/features/closing/ClosingSheet";
import { useUnsavedSync } from "@/features/grid/editing/useUnsavedSync";
import { WriteApprovalDialog } from "@/features/safety/WriteApprovalDialog";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { SearchShortcut } from "@/features/search/SearchShortcut";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";
import { useShortcuts } from "@/stores/shortcuts";

// What only a connected window needs is loaded when the first connection opens, so the welcome
// screen starts without the sidebar, the editor, the grid and the palette.
const Sidebar = lazy(() =>
  import("@/components/layout/Sidebar").then((m) => ({ default: m.Sidebar })),
);
const ConnectedView = lazy(() =>
  import("@/features/connections/ConnectedView").then((m) => ({ default: m.ConnectedView })),
);
const CommandPalette = lazy(() =>
  import("@/features/palette/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const ShortcutsDialog = lazy(() =>
  import("@/features/shortcuts/ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })),
);

/** Below this width the explorer slides over the tabs instead of standing beside them. */
const NARROW = "(max-width: 56rem)";

function useNarrowWindow() {
  useEffect(() => {
    const media = window.matchMedia(NARROW);
    const apply = () => useLayoutStore.getState().setNarrow(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
}

/**
 * Window layout: panels floating on a darker canvas. Title bar · explorer | tabs | the front tab's
 * own panel · status bar; the welcome screen until something is open.
 */
export function AppShell() {
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const connected = activeId !== null;
  const openCount = useSessionStore((s) => s.openIds.length);
  const narrow = useLayoutStore((s) => s.narrow);
  const drawerOpen = useLayoutStore((s) => s.drawerOpen);
  const sidebarCollapsed = useLayoutStore((s) => s.sidebarCollapsed);
  const explorerShown = openCount > 0 && (narrow ? drawerOpen : !sidebarCollapsed);
  const [rightSlot, setRightSlot] = useState<HTMLElement | null>(null);
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const room = useHalves((s) => s.fits);
  const two = useTabsStore((s) => s.split !== null) && room;

  useTabShortcuts(connected);
  useNarrowWindow();
  useUnsavedSync();
  useWorkspacePersistence();

  useShortcutDispatcher();
  useFocusAreas();
  useShortcut("app.find", () => usePaletteStore.getState().toggle("tables"), {
    enabled: connected,
  });
  useShortcut("app.commands", () => usePaletteStore.getState().toggle("all"), {
    enabled: connected,
  });
  useShortcut("app.databases", () => usePaletteStore.getState().toggle("databases"), {
    enabled: connected,
  });
  useShortcut("app.sidebar", () => toggleSidebar(), { enabled: openCount > 0 });
  // Also stops the webview from reloading the whole app.
  useShortcut(
    "app.reload",
    () => {
      if (!activeId) return false;
      void refreshSchema(activeId);
      void refreshData(activeId);
    },
    { enabled: connected },
  );
  useShortcut("app.shortcuts", () => useShortcuts.getState().toggleDialog());

  // Find and Export stand for a few commands and ask them in turn: the sidebar when the focus is
  // there, else the rows; the table or the query in front.
  useShortcut("edit.find", () => runFirst(["sidebar.filter", "grid.find", "table.filter"]), {
    enabled: connected,
  });
  useShortcut("file.export", () => runFirst(["table.export", "query.export"]), {
    enabled: connected,
  });

  // File and View.
  useShortcut("app.newWindow", () => void commands.openWindow(null, false));
  useShortcut("app.newConnection", () => useWelcome.getState().requestNewConnection());
  useShortcut(
    "file.import",
    () =>
      useImportDialog
        .getState()
        .open({ schema: useBrowserStore.getState().schema ?? "public", table: null }),
    { enabled: connected },
  );
  useShortcut("file.backup", () => useBackupDialog.getState().show("backup"), {
    enabled: connected,
  });
  useShortcut("file.restore", () => useBackupDialog.getState().show("restore"), {
    enabled: connected,
  });
  useShortcut("app.theme.system", () => useAppearance.getState().set({ mode: "system" }));
  useShortcut("app.theme.light", () => useAppearance.getState().set({ mode: "light" }));
  useShortcut("app.theme.dark", () => useAppearance.getState().set({ mode: "dark" }));
  useShortcut("view.zoomIn", () =>
    useAppearance.getState().set({ zoom: stepZoom(useAppearance.getState().zoom, 1) }),
  );
  useShortcut("view.zoomOut", () =>
    useAppearance.getState().set({ zoom: stepZoom(useAppearance.getState().zoom, -1) }),
  );
  useShortcut("view.zoomReset", () => useAppearance.getState().set({ zoom: 1 }));
  // AngkorDB ▸ Check for Updates, and the check a few seconds after launch.
  useShortcut("app.checkUpdates", () => void useUpdates.getState().check({ manual: true }));
  useLaunchUpdateCheck();
  useNativeMenu();
  useDockOpen();
  useWatchLink(activeId);
  useEnvironmentColor(activeId);
  const offline = useLink((s) => s.link.state === "lost") && connected;
  useShortcut("app.settings", () => void commands.openSettings());

  return (
    <div data-canvas className="flex h-full flex-col bg-canvas">
      <TitleBar explorer={openCount === 0 ? "none" : explorerShown ? "shown" : "hidden"} />
      {activeId && <SearchShortcut connectionId={activeId} />}

      {connected && <OfflineBar />}
      {/* Without a server there is nothing live here: the color goes until it is back. */}
      <div
        className={cn("relative flex min-h-0 flex-1 gap-1.5 px-2", offline && "grayscale-[0.9]")}
      >
        {explorerShown && (
          <Suspense fallback={null}>
            {narrow && (
              <button
                type="button"
                aria-label="Close explorer"
                onClick={() => useLayoutStore.getState().closeDrawer()}
                className="absolute inset-0 z-20 bg-canvas/70"
              />
            )}
            <Sidebar />
          </Suspense>
        )}
        {openCount > 0 && !explorerShown && <SidebarPeek />}
        {connected ? (
          <RightSlotContext value={rightSlot}>
            <main data-area="content" className="flex min-w-0 flex-1 flex-col">
              {/* The top of the first card; the front tab's view draws the rest of it. */}
              <div
                className={cn(
                  "shrink-0 overflow-hidden border bg-background",
                  // Over two halves it is a card of its own; each half has its top.
                  two ? "mb-1.5 rounded-xl" : "rounded-t-xl border-b-0",
                )}
              >
                <TabBar />
                <TabToolbar />
              </div>
              <Suspense
                fallback={<div className="min-h-0 flex-1 panel rounded-t-none border-t-0" />}
              >
                <ConnectedView />
              </Suspense>
            </main>
            <div
              ref={setRightSlot}
              data-area="details"
              className={cn(
                "flex min-h-0 shrink-0 empty:hidden",
                "[&:has([data-of-half=focused])>[data-of-half=other]]:hidden",
                narrow && "absolute inset-y-0 right-2 z-10 max-w-[85vw] shadow-2xl",
              )}
            />
          </RightSlotContext>
        ) : (
          <main data-area="content" className="min-w-0 flex-1 panel">
            <WelcomeScreen />
          </main>
        )}
      </div>
      <StatusBar />

      {activeId && <ConnectionHosts connectionId={activeId} />}
      <ConnectionDialogs />
      {activeId && (
        <Suspense fallback={null}>
          <CommandPalette connectionId={activeId} />
        </Suspense>
      )}
      <ClosingSheet />
      <WriteApprovalDialog />
      <Suspense fallback={null}>
        <ShortcutsDialog />
      </Suspense>
      <QuitConfirmDialog />
      <UpdateBanner />
      <Toasts />
      <ShortcutHints />
      <FileDropZone />
    </div>
  );
}
