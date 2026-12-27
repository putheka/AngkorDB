import { DatabaseIcon, DownloadIcon, PlusIcon, SearchIcon, UploadIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";

import type { ConnectionConfig } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConnectionFileDialog } from "@/features/connections/ConnectionFileDialog";
import { ConnectionRow } from "@/features/connections/ConnectionRow";
import { useConnections, useDuplicateConnection } from "@/features/connections/useConnections";
import { ReopenSetting } from "@/features/workspace/ReopenSetting";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { useSessionStore } from "@/stores/session";
import { useWelcome } from "@/stores/welcome";

interface Section {
  /** null = a single ungrouped list, no heading */
  name: string | null;
  items: ConnectionConfig[];
}

const byName = (a: ConnectionConfig, b: ConnectionConfig) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

function matches(connection: ConnectionConfig, query: string) {
  return [
    connection.name,
    connection.host,
    connection.database,
    connection.user,
    connection.group ?? "",
  ].some((value) => value.toLowerCase().includes(query));
}

function groupConnections(connections: ConnectionConfig[]): Section[] {
  const named = new Map<string, ConnectionConfig[]>();
  const ungrouped: ConnectionConfig[] = [];
  for (const connection of connections) {
    if (!connection.group) {
      ungrouped.push(connection);
      continue;
    }
    const bucket = named.get(connection.group);
    if (bucket) bucket.push(connection);
    else named.set(connection.group, [connection]);
  }

  const sections: Section[] = [...named.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: "base" }))
    .map(([name, items]) => ({ name, items: items.sort(byName) }));
  if (ungrouped.length > 0) {
    sections.push({ name: named.size > 0 ? "Other" : null, items: ungrouped.sort(byName) });
  }
  return sections;
}

export function WelcomeScreen() {
  const { data: connections = [], isLoading, error: loadError } = useConnections();
  const duplicate = useDuplicateConnection();
  const { requestNewConnection, edit, askDelete, problem, setProblem } = useWelcome();

  const connect = useSessionStore((s) => s.connect);
  const connectingId = useSessionStore((s) => s.connectingId);
  const openIds = useSessionStore((s) => s.openIds);
  const connectError = useSessionStore((s) => s.error);
  const clearConnectError = useSessionStore((s) => s.clearError);

  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fileDialog, setFileDialog] = useState<"import" | "export" | null>(null);

  const query = search.trim().toLowerCase();
  const sections = useMemo(
    () => groupConnections(query ? connections.filter((c) => matches(c, query)) : connections),
    [connections, query],
  );
  const message = problem ?? connectError ?? (loadError ? errorMessage(loadError) : null);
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

  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col gap-4 px-6 pt-10 pb-6">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="text-xl font-semibold">Connections</h1>
          <p className="text-sm text-muted-foreground">Double-click a connection to open it.</p>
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
            value={search}
            onChange={(e) => setSearch(e.target.value)}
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

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? null : connections.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted-foreground">
            <DatabaseIcon className="size-10" />
            <p className="text-sm">No connections yet.</p>
            <Button variant="outline" onClick={() => requestNewConnection()}>
              Add your first connection
            </Button>
          </div>
        ) : sections.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No connections match “{search.trim()}”.
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {sections.map((section) => (
              <section key={section.name ?? "all"}>
                {section.name && (
                  <h2 className="px-3 pb-1.5 text-xs font-semibold text-muted-foreground uppercase">
                    {section.name}
                  </h2>
                )}
                <ul className="flex flex-col gap-0.5">
                  {section.items.map((connection) => (
                    <ConnectionRow
                      key={connection.id}
                      connection={connection}
                      open={openIds.includes(connection.id)}
                      selected={selectedId === connection.id}
                      connecting={connectingId === connection.id}
                      disabled={connectingId !== null}
                      onSelect={() => setSelectedId(connection.id)}
                      onConnect={() => void connect(connection)}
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
