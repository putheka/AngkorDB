import { DownloadIcon, PlusIcon, SearchIcon, UploadIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import type { ConnectionConfig } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConnectionFileDialog } from "@/features/connections/ConnectionFileDialog";
import {
  matchesConnection,
  readyConnection,
  sectionsOf,
} from "@/features/connections/connectionList";
import { ConnectionRow } from "@/features/connections/ConnectionRow";
import { FirstLaunch } from "@/features/connections/first/FirstLaunch";
import { useConnecting } from "@/features/connections/useConnecting";
import { useConnections, useDuplicateConnection } from "@/features/connections/useConnections";
import { ReopenSetting } from "@/features/workspace/ReopenSetting";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { useLastOpened } from "@/stores/lastOpened";
import { useSessionStore } from "@/stores/session";
import { useWelcome } from "@/stores/welcome";

export function WelcomeScreen() {
  const { data: connections = [], isLoading, error: loadError } = useConnections();
  const duplicate = useDuplicateConnection();
  const connecting = useConnecting(connections);
  const { requestNewConnection, edit, askDelete, problem, setProblem } = useWelcome();

  const connect = useSessionStore((s) => s.connect);
  const connectingId = useSessionStore((s) => s.connectingId);
  const openIds = useSessionStore((s) => s.openIds);
  const connectError = useSessionStore((s) => s.error);
  const failedId = useSessionStore((s) => s.failedId);
  const failures = useSessionStore((s) => s.failures);
  const cancelConnect = useSessionStore((s) => s.cancelConnect);
  const clearConnectError = useSessionStore((s) => s.clearError);

  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fileDialog, setFileDialog] = useState<"import" | "export" | null>(null);

  const [starting, setStarting] = useState(false);

  const openedAt = useLastOpened((s) => s.openedAt);
  const sections = useMemo(
    () =>
      sectionsOf(
        connections.filter((c) => matchesConnection(c, search)),
        openedAt,
      ),
    [connections, search, openedAt],
  );
  const shown = sections.flatMap((s) => s.items);
  // What Return opens: the row chosen, or the one used last until a row is chosen.
  const selected = shown.some((c) => c.id === selectedId)
    ? selectedId
    : readyConnection(sections, openedAt);
  const searchBox = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // Typing anywhere on this screen searches.
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const at = document.activeElement;
      if (e.key === "Escape" && !at?.closest("[role=dialog], [role=menu]")) {
        void useSessionStore.getState().cancelConnect();
        return;
      }
      if (e.key.length !== 1 || e.key === " ") return;
      if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) return;
      if (at?.closest("[role=dialog], [role=menu]")) return;
      searchBox.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const move = (step: 1 | -1) => {
    const at = shown.findIndex((c) => c.id === selected);
    const next = shown[Math.min(Math.max(at + step, 0), shown.length - 1)];
    if (!next) return;
    setSelectedId(next.id);
    list.current
      ?.querySelector(`[data-connection="${CSS.escape(next.id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };
  const onSearchKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = shown.find((c) => c.id === selected);
      if (chosen) void connect(chosen);
    } else if (e.key === "Escape") {
      // While something is being opened, Escape is about that (see above).
      if (connectingId === null) setSearch("");
    }
  };
  // A connection that failed says so on its own row, when that is on the screen.
  const onRow = shown.some((c) => c.id === failedId);
  const message =
    problem ?? (onRow ? null : connectError) ?? (loadError ? errorMessage(loadError) : null);
  const dismissMessage = () => {
    setProblem(null);
    clearConnectError();
  };

  function handleDuplicate(connection: ConnectionConfig) {
    duplicate.mutate(connection.id, {
      onSuccess: (copy) => setSelectedId(copy.id),
      onError: (e) => setProblem(errorMessage(e)),
    });
  }

  // Nothing saved yet: only the ways to get started.
  if (starting || (!isLoading && loadError === null && connections.length === 0)) {
    return (
      <>
        <FirstLaunch onImport={() => setFileDialog("import")} onBusy={setStarting} />
        {fileDialog && (
          <ConnectionFileDialog
            mode={fileDialog}
            connections={connections}
            onClose={() => setFileDialog(null)}
          />
        )}
      </>
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col gap-4 px-6 pt-10 pb-6">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="text-xl font-semibold">Connections</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setFileDialog("import")}>
            <UploadIcon /> Import…
          </Button>
          <Button
            variant="ghost"
            disabled={connections.length === 0}
            onClick={() => setFileDialog("export")}
          >
            <DownloadIcon /> Export…
          </Button>
          <Button onClick={() => requestNewConnection()}>
            <PlusIcon /> New connection
          </Button>
        </div>
      </header>

      {connections.length > 0 && (
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchBox}
            // Ready for Return (the last one used) and for typing the moment the app is up.
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search connections"
            aria-label="Search connections"
            className="pl-8"
            autoComplete="off"
          />
        </div>
      )}

      {message && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <p className="flex-1">{message}</p>
          <button type="button" aria-label="Dismiss" onClick={dismissMessage}>
            <XIcon className="size-4" />
          </button>
        </div>
      )}

      <div ref={list} className="scroll-edge min-h-0 flex-1 overflow-y-auto p-0.5">
        {isLoading || connections.length === 0 ? null : sections.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No connections match “{search.trim()}”.
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {sections.map((section) => (
              <section key={section.name ?? "all"}>
                {section.name && (
                  <h2 className="px-1 pb-1.5 text-xs font-semibold text-muted-foreground">
                    {section.name}
                  </h2>
                )}
                <ul className="flex flex-col gap-1.5">
                  {section.items.map((connection) => (
                    <ConnectionRow
                      key={connection.id}
                      connection={connection}
                      open={openIds.includes(connection.id)}
                      selected={selected === connection.id}
                      openedAt={openedAt[connection.id]}
                      connecting={connectingId === connection.id}
                      waiting={connecting?.id === connection.id ? connecting.words : null}
                      failure={failures[connection.id]}
                      onCancel={() => void cancelConnect()}
                      onSelect={() => setSelectedId(connection.id)}
                      onConnect={() => {
                        setSelectedId(connection.id);
                        void connect(connection);
                      }}
                      onConnectInNewWindow={() => void commands.openWindow(connection.id, false)}
                      onEdit={() => edit(connection)}
                      onDuplicate={() => handleDuplicate(connection)}
                      onDelete={() => askDelete(connection)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      <p role="status" className="sr-only">
        {connecting && `${connecting.name}: ${connecting.words}`}
      </p>
      <ReopenSetting />

      {fileDialog && (
        <ConnectionFileDialog
          mode={fileDialog}
          connections={connections}
          onClose={() => setFileDialog(null)}
        />
      )}
    </div>
  );
}
